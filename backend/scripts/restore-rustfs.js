#!/usr/bin/env node
/**
 * Verified RustFS Object Storage Restore Utility
 *
 * Verifies every backed-up object's SHA-256 digest against `manifest.json`
 * before uploading it back to RustFS with its original object key and content type.
 *
 * Usage:
 *   node scripts/restore-rustfs.js --dir /var/backups/resonance/rustfs [--verify-only]
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

require('@babel/register');
const { s3PutObject } = require('../src/security/s3-backup-client');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
} catch {
  // Optional
}

function getArg(name) {
  const idx = process.argv.indexOf(name);
  return idx !== -1 ? process.argv[idx + 1] : null;
}

async function restoreRustfs({
  backupDir = getArg('--dir') || process.env.RUSTFS_BACKUP_DIR || path.resolve(__dirname, '../backups/rustfs'),
  verifyOnly = process.argv.includes('--verify-only'),
} = {}) {
  const manifestPath = path.join(backupDir, 'manifest.json');
  const objectsDir = path.join(backupDir, 'objects');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest not found at ${manifestPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entries = Object.values(manifest.objects || {});

  const target = verifyOnly
    ? null
    : {
        endpoint: (process.env.RUSTFS_ENDPOINT || process.env.STORAGE_ENDPOINT || '').trim(),
        bucket: (process.env.RUSTFS_BUCKET || process.env.STORAGE_BUCKET || manifest.bucket || 'musicstream').trim(),
        accessKey: (process.env.RUSTFS_ACCESS_KEY || process.env.STORAGE_ACCESS_KEY || '').trim(),
        secretKey: (process.env.RUSTFS_SECRET_KEY || process.env.STORAGE_SECRET_KEY || '').trim(),
        region: 'us-east-1',
      };

  let verifiedCount = 0;
  let restoredCount = 0;

  for (const entry of entries) {
    const safeKey = String(entry.key || '').replace(/^\/+/, '');
    if (!safeKey || safeKey.includes('..')) {
      throw new Error(`Unsafe object key in manifest: ${entry.key}`);
    }
    const localFile = path.join(objectsDir, safeKey);
    if (!fs.existsSync(localFile)) {
      throw new Error(`Missing backup object file: ${safeKey}`);
    }

    const buf = fs.readFileSync(localFile);
    const actualSha256 = crypto.createHash('sha256').update(buf).digest('hex');
    if (entry.sha256 && actualSha256 !== entry.sha256) {
      throw new Error(`SHA-256 integrity mismatch for object: ${safeKey}`);
    }
    verifiedCount++;

    if (!verifyOnly) {
      await s3PutObject({
        ...target,
        key: safeKey,
        body: buf,
        contentType: entry.contentType || 'application/octet-stream',
      });
      restoredCount++;
    }
  }

  console.log(
    JSON.stringify({
      event: verifyOnly ? 'rustfs_backup_verified' : 'rustfs_restore_completed',
      verifiedCount,
      restoredCount,
    }),
  );

  return { verifiedCount, restoredCount };
}

if (require.main === module) {
  restoreRustfs()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[RustFS Restore] Failed:', err.message);
      process.exit(1);
    });
}

module.exports = { restoreRustfs };
