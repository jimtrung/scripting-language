#!/usr/bin/env node
/**
 * Verified Encrypted PostgreSQL Backup Restore Utility
 *
 * Security & Safety Guarantees:
 *   1. Verifies ciphertext SHA-256 digest before decryption.
 *   2. Decrypts via AES-256-GCM (verifying authentication tag) using BACKUP_ENCRYPTION_KEY.
 *   3. Verifies decrypted plaintext SHA-256 digest.
 *   4. Refuses to restore into a non-empty database unless `--confirm-destructive` is passed.
 *   5. Supports both PostgreSQL custom-format dumps (`pg_restore`) and plain SQL (`psql`).
 *
 * Usage:
 *   BACKUP_ENCRYPTION_KEY="<key>" node scripts/restore-backup.js \
 *     --file /var/backups/resonance/postgres_2026-12-11_02-00-00.dump.enc \
 *     [--target-url postgresql://user:pass@127.0.0.1:5432/restore_test] \
 *     [--verify-only] [--confirm-destructive]
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client } = require('pg');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
} catch {
  // Optional
}

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : null;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function getKey() {
  const raw = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    throw new Error('BACKUP_ENCRYPTION_KEY environment variable is required to decrypt backups');
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

async function isTargetDatabaseNonEmpty(targetUrl) {
  const client = new Client({ connectionString: targetUrl });
  await client.connect();
  try {
    const res = await client.query(
      `SELECT COUNT(*)::int AS cnt
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    return (res.rows[0]?.cnt || 0) > 0;
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  const filePath = getArg('--file');
  const verifyOnly = process.argv.includes('--verify-only');
  const confirmDestructive = process.argv.includes('--confirm-destructive');
  const targetUrl = getArg('--target-url') || process.env.DATABASE_URL;

  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Backup file not found: ${filePath || '(missing --file)'}`);
  }

  let meta = {};
  const metaPath = `${filePath}.meta.json`;
  if (fs.existsSync(metaPath)) {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  }

  const ivHex = getArg('--iv') || meta.ivHex;
  const authTagHex = getArg('--tag') || meta.authTagHex;
  const expectedCipherSha = getArg('--sha256-ciphertext') || meta.sha256Ciphertext;
  const expectedPlainSha = getArg('--sha256-plaintext') || meta.sha256Plaintext;
  const format = getArg('--format') || meta.format || (filePath.includes('.dump') ? 'custom' : 'plain');

  if (!ivHex || !authTagHex) {
    throw new Error('Missing AES-256-GCM IV/authTag (provide .meta.json sidecar or --iv and --tag)');
  }

  const ciphertext = fs.readFileSync(filePath);
  const actualCipherSha = sha256Hex(ciphertext);
  if (expectedCipherSha && actualCipherSha !== expectedCipherSha) {
    throw new Error(`Ciphertext SHA-256 mismatch! Expected ${expectedCipherSha}, got ${actualCipherSha}`);
  }

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getKey(),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));

  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('AES-256-GCM decryption failed: authentication tag mismatch or wrong BACKUP_ENCRYPTION_KEY');
  }

  const actualPlainSha = sha256Hex(plaintext);
  if (expectedPlainSha && actualPlainSha !== expectedPlainSha) {
    throw new Error(`Plaintext SHA-256 mismatch! Expected ${expectedPlainSha}, got ${actualPlainSha}`);
  }

  console.log(
    JSON.stringify({
      event: 'backup_integrity_verified',
      format,
      decryptedBytes: plaintext.length,
      sha256Ciphertext: actualCipherSha,
      sha256Plaintext: actualPlainSha,
    }),
  );

  if (verifyOnly) {
    return;
  }

  if (!targetUrl) {
    throw new Error('Target database URL is required (--target-url or DATABASE_URL)');
  }

  const hasExistingTables = await isTargetDatabaseNonEmpty(targetUrl);
  if (hasExistingTables && !confirmDestructive) {
    throw new Error(
      'Refusing to restore into a non-empty database without explicit --confirm-destructive flag.',
    );
  }

  const tmpFile = path.join(
    os.tmpdir(),
    `resonance_restore_${crypto.randomBytes(8).toString('hex')}.${format === 'custom' ? 'dump' : 'sql'}`,
  );
  fs.writeFileSync(tmpFile, plaintext, { mode: 0o600 });

  try {
    if (format === 'custom') {
      const args = ['--dbname', targetUrl, '--no-owner', '--no-acl'];
      if (hasExistingTables && confirmDestructive) {
        args.push('--clean', '--if-exists');
      }
      args.push(tmpFile);
      execFileSync('pg_restore', args, { stdio: 'inherit' });
    } else {
      execFileSync('psql', [targetUrl, '-v', 'ON_ERROR_STOP=1', '-f', tmpFile], {
        stdio: 'inherit',
      });
    }
    console.log(JSON.stringify({ event: 'postgres_restore_completed', format }));
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
}

main().catch((err) => {
  console.error('[Restore] Failed:', err.message);
  process.exit(1);
});
