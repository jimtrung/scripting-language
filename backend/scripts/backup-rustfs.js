#!/usr/bin/env node
/**
 * Independent RustFS Object Storage Incremental Backup Utility
 *
 * Backs up audio files, cover images, and avatars from RustFS while preserving
 * exact object keys, content types, and SHA-256 integrity checksums.
 * Supports incremental sync (skips unchanged objects) and optional remote off-site
 * upload to S3-compatible storage (Cloudflare R2, Backblaze B2, S3).
 *
 * Usage:
 *   node scripts/backup-rustfs.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

require('@babel/register');
const {
  s3ListObjects,
  s3GetObject,
  s3PutObject,
} = require('../src/security/s3-backup-client');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
} catch {
  // Optional
}

function getRustfsConfig() {
  const endpoint = (process.env.RUSTFS_ENDPOINT || process.env.STORAGE_ENDPOINT || '').trim();
  const bucket = (process.env.RUSTFS_BUCKET || process.env.STORAGE_BUCKET || 'musicstream').trim();
  const accessKey = (process.env.RUSTFS_ACCESS_KEY || process.env.STORAGE_ACCESS_KEY || '').trim();
  const secretKey = (process.env.RUSTFS_SECRET_KEY || process.env.STORAGE_SECRET_KEY || '').trim();
  if (!endpoint || !accessKey || !secretKey) {
    throw new Error('RustFS credentials (RUSTFS_ENDPOINT, RUSTFS_ACCESS_KEY, RUSTFS_SECRET_KEY) are required');
  }
  return { endpoint, bucket, accessKey, secretKey, region: 'us-east-1' };
}

function getRemoteConfig() {
  const endpoint = (process.env.BACKUP_ENDPOINT || '').trim();
  const bucket = (process.env.BACKUP_BUCKET || '').trim();
  const accessKey = (process.env.BACKUP_ACCESS_KEY || '').trim();
  const secretKey = (process.env.BACKUP_SECRET_KEY || '').trim();
  const region = (process.env.BACKUP_REGION || 'auto').trim();
  const prefix = (process.env.RUSTFS_BACKUP_PREFIX || 'rustfs-backups').replace(/^\/+|\/+$/g, '');
  if (!endpoint || !bucket || !accessKey || !secretKey) return null;
  return { endpoint, bucket, accessKey, secretKey, region, prefix };
}

async function backupRustfs({
  outputDir = process.env.RUSTFS_BACKUP_DIR || path.resolve(__dirname, '../backups/rustfs'),
} = {}) {
  const source = getRustfsConfig();
  const remote = getRemoteConfig();

  const objectsDir = path.join(outputDir, 'objects');
  const manifestPath = path.join(outputDir, 'manifest.json');
  fs.mkdirSync(objectsDir, { recursive: true, mode: 0o700 });

  let previousManifest = { objects: {} };
  if (fs.existsSync(manifestPath)) {
    try {
      previousManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      previousManifest = { objects: {} };
    }
  }

  const liveObjects = await s3ListObjects(source);
  const nextObjects = {};
  let downloaded = 0;
  let skipped = 0;

  for (const obj of liveObjects) {
    // Reject any path-traversal object key safely
    const safeKey = obj.key.replace(/^\/+/, '');
    if (!safeKey || safeKey.includes('..')) continue;

    const localFile = path.join(objectsDir, safeKey);
    const prev = previousManifest.objects?.[safeKey];

    if (
      prev &&
      prev.etag &&
      prev.etag === obj.etag &&
      prev.size === obj.size &&
      fs.existsSync(localFile)
    ) {
      nextObjects[safeKey] = prev;
      skipped++;
      continue;
    }

    const fetched = await s3GetObject({ ...source, key: safeKey });
    const sha256 = crypto.createHash('sha256').update(fetched.buffer).digest('hex');

    fs.mkdirSync(path.dirname(localFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(localFile, fetched.buffer, { mode: 0o600 });

    if (remote) {
      await s3PutObject({
        ...remote,
        key: `${remote.prefix}/objects/${safeKey}`,
        body: fetched.buffer,
        contentType: fetched.contentType,
      });
    }

    nextObjects[safeKey] = {
      key: safeKey,
      size: fetched.buffer.length,
      etag: obj.etag || fetched.etag || '',
      contentType: fetched.contentType,
      sha256,
      backedUpAt: new Date().toISOString(),
    };
    downloaded++;
  }

  const manifest = {
    bucket: source.bucket,
    updatedAt: new Date().toISOString(),
    totalObjects: Object.keys(nextObjects).length,
    objects: nextObjects,
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });

  if (remote) {
    await s3PutObject({
      ...remote,
      key: `${remote.prefix}/manifest.json`,
      body: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
      contentType: 'application/json',
    });
  }

  console.log(
    JSON.stringify({
      event: 'rustfs_backup_completed',
      bucket: source.bucket,
      totalObjects: manifest.totalObjects,
      downloaded,
      skippedIncremental: skipped,
      remoteSynced: Boolean(remote),
    }),
  );

  return manifest;
}

if (require.main === module) {
  backupRustfs()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[RustFS Backup] Failed:', err.message);
      process.exit(1);
    });
}

module.exports = { backupRustfs };
