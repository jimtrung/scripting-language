#!/usr/bin/env node
/**
 * Streaming Encrypted PostgreSQL Backup Utility
 *
 * Features:
 *   - Uses PostgreSQL custom format (`pg_dump -Fc -Z 6`) streamed directly through
 *     AES-256-GCM encryption + SHA-256 integrity hashing (no full-dump RAM buffering).
 *   - Naming: `postgres_YYYY-MM-DD_HH-mm-ss.dump.enc` + `.meta.json` sidecar.
 *   - Supports remote off-site upload to S3-compatible storage (Cloudflare R2, Backblaze B2, S3).
 *   - Enforces GFS retention policy (default: 7 daily, 4 weekly, 6 monthly).
 *   - Retries transient failures and notifies administrators via BACKUP_ALERT_WEBHOOK_URL.
 *
 * Usage:
 *   node scripts/backup-postgres.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

require('@babel/register');
const {
  s3PutObject,
  s3DeleteObject,
  computeGfsRetentionPruneList,
} = require('../src/security/s3-backup-client');
const { resolvePgBinary } = require('../src/security/backup.service');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
} catch {
  // Optional in containerized environments
}

function getBackupEncryptionKey() {
  const raw = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('BACKUP_ENCRYPTION_KEY must be set in production');
    }
    const fallback = process.env.JWT_SECRET || 'dev-backup-encryption-key-not-for-prod';
    return crypto.createHash('sha256').update(fallback, 'utf8').digest();
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}_` +
    `${pad(date.getUTCHours())}-${pad(date.getUTCMinutes())}-${pad(date.getUTCSeconds())}`
  );
}

function getRemoteConfig() {
  const endpoint = (process.env.BACKUP_ENDPOINT || '').trim();
  const bucket = (process.env.BACKUP_BUCKET || '').trim();
  const accessKey = (process.env.BACKUP_ACCESS_KEY || '').trim();
  const secretKey = (process.env.BACKUP_SECRET_KEY || '').trim();
  const region = (process.env.BACKUP_REGION || 'auto').trim();
  const prefix = (process.env.BACKUP_REPOSITORY || 'postgres-backups').replace(/^\/+|\/+$/g, '');

  if (!endpoint || !bucket || !accessKey || !secretKey) {
    return null;
  }
  return { endpoint, bucket, accessKey, secretKey, region, prefix };
}

async function notifyFailure(message, details = {}) {
  const webhookUrl = (process.env.BACKUP_ALERT_WEBHOOK_URL || '').trim();
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'postgres_backup_failed',
        timestamp: new Date().toISOString(),
        message,
        ...details,
      }),
    });
  } catch {
    // Do not mask original backup error
  }
}

async function runStreamingPgDump(outputPath) {
  const key = getBackupEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plainHash = crypto.createHash('sha256');
  const cipherHash = crypto.createHash('sha256');
  let ciphertextBytes = 0;

  const hashPlainStream = new Transform({
    transform(chunk, _enc, cb) {
      plainHash.update(chunk);
      cb(null, chunk);
    },
  });

  const hashCipherStream = new Transform({
    transform(chunk, _enc, cb) {
      cipherHash.update(chunk);
      ciphertextBytes += chunk.length;
      cb(null, chunk);
    },
  });

  const dbName = process.env.DB_NAME || 'scripting-language';
  const args = process.env.DATABASE_URL
    ? ['--dbname', process.env.DATABASE_URL, '-Fc', '-Z', '6', '--no-owner', '--no-acl']
    : [
        '-h',
        process.env.DB_HOST || 'localhost',
        '-p',
        String(process.env.DB_PORT || 5432),
        '-U',
        process.env.DB_USERNAME || 'postgres',
        '-Fc',
        '-Z',
        '6',
        '--no-owner',
        '--no-acl',
        dbName,
      ];

  const pgDump = spawn(resolvePgBinary('pg_dump'), args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PGPASSWORD: process.env.DB_PASSWORD || '',
    },
  });

  let stderrBuf = '';
  pgDump.stderr.on('data', (d) => {
    stderrBuf += d.toString('utf8');
  });

  const outStream = fs.createWriteStream(outputPath, { mode: 0o600 });

  const dumpExitPromise = new Promise((resolve, reject) => {
    pgDump.on('error', reject);
    pgDump.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pg_dump exited with code ${code}: ${stderrBuf.trim()}`));
    });
  });

  try {
    await Promise.all([
      pipeline(pgDump.stdout, hashPlainStream, cipher, hashCipherStream, outStream),
      dumpExitPromise,
    ]);
  } catch (err) {
    if (fs.existsSync(outputPath)) {
      fs.unlinkSync(outputPath);
    }
    throw err;
  }

  return {
    ivHex: iv.toString('hex'),
    authTagHex: cipher.getAuthTag().toString('hex'),
    sha256Plaintext: plainHash.digest('hex'),
    sha256Ciphertext: cipherHash.digest('hex'),
    fileSize: ciphertextBytes,
  };
}

async function applyLocalAndRemoteRetention(backupDir, remoteCfg) {
  const daily = Math.max(parseInt(process.env.BACKUP_RETENTION_DAILY || '7', 10) || 7, 1);
  const weekly = Math.max(parseInt(process.env.BACKUP_RETENTION_WEEKLY || '4', 10) || 4, 0);
  const monthly = Math.max(parseInt(process.env.BACKUP_RETENTION_MONTHLY || '6', 10) || 6, 0);

  const metaFiles = fs
    .readdirSync(backupDir)
    .filter((f) => f.startsWith('postgres_') && f.endsWith('.meta.json'));

  const records = [];
  for (const mf of metaFiles) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(backupDir, mf), 'utf8'));
      records.push({ ...parsed, metaFile: mf });
    } catch {
      // Skip malformed metadata
    }
  }

  const toPrune = computeGfsRetentionPruneList(records, { daily, weekly, monthly });
  for (const item of toPrune) {
    const encPath = path.join(backupDir, item.fileName);
    const metaPath = path.join(backupDir, item.metaFile);
    if (fs.existsSync(encPath)) fs.unlinkSync(encPath);
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);

    if (remoteCfg && item.remoteKey) {
      await s3DeleteObject({ ...remoteCfg, key: item.remoteKey }).catch(() => {});
      await s3DeleteObject({ ...remoteCfg, key: `${item.remoteKey}.meta.json` }).catch(() => {});
    }
  }

  return { prunedCount: toPrune.length };
}

async function executeBackupWithRetry() {
  if (process.env.BACKUP_ENABLED === 'false') {
    console.log('[Backup] BACKUP_ENABLED=false; skipping PostgreSQL backup.');
    return { skipped: true };
  }

  const backupDir = process.env.BACKUP_DIR || path.resolve(__dirname, '../backups');
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  const maxAttempts = Math.max(parseInt(process.env.BACKUP_RETRIES || '3', 10) || 3, 1);
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const now = new Date();
      const baseName = `postgres_${formatTimestamp(now)}.dump`;
      const fileName = `${baseName}.enc`;
      const outputPath = path.join(backupDir, fileName);
      const metaPath = path.join(backupDir, `${fileName}.meta.json`);

      const stats = await runStreamingPgDump(outputPath);
      const remoteCfg = getRemoteConfig();
      let remoteKey = null;

      if (remoteCfg) {
        remoteKey = `${remoteCfg.prefix}/${fileName}`;
        await s3PutObject({
          ...remoteCfg,
          key: remoteKey,
          body: fs.readFileSync(outputPath),
          contentType: 'application/octet-stream',
        });
      }

      const metadata = {
        id: crypto.randomUUID(),
        format: 'custom',
        databaseName: process.env.DB_NAME || 'scripting-language',
        fileName,
        fileSize: stats.fileSize,
        sha256Ciphertext: stats.sha256Ciphertext,
        sha256Plaintext: stats.sha256Plaintext,
        encryptionAlg: 'aes-256-gcm',
        ivHex: stats.ivHex,
        authTagHex: stats.authTagHex,
        remoteKey,
        createdAt: now.toISOString(),
      };

      fs.writeFileSync(metaPath, JSON.stringify(metadata, null, 2), { mode: 0o600 });

      if (remoteCfg && remoteKey) {
        await s3PutObject({
          ...remoteCfg,
          key: `${remoteKey}.meta.json`,
          body: Buffer.from(JSON.stringify(metadata, null, 2), 'utf8'),
          contentType: 'application/json',
        });
      }

      const retention = await applyLocalAndRemoteRetention(backupDir, remoteCfg);
      console.log(
        JSON.stringify({
          event: 'postgres_backup_completed',
          fileName,
          fileSize: stats.fileSize,
          sha256Ciphertext: stats.sha256Ciphertext,
          remoteUploaded: Boolean(remoteKey),
          prunedCount: retention.prunedCount,
        }),
      );
      return metadata;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 2000));
      }
    }
  }

  await notifyFailure(lastError.message, { attempts: maxAttempts });
  throw lastError;
}

if (require.main === module) {
  executeBackupWithRetry()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Backup] PostgreSQL backup failed:', err.message);
      process.exit(1);
    });
}

module.exports = { executeBackupWithRetry };
