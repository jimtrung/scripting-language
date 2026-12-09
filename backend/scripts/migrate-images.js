#!/usr/bin/env node
/**
 * Idempotent, resumable migration script for existing images in PostgreSQL + RustFS.
 *
 * Scans profiles.avatar_url, artists.avatar_url, and tracks.cover_url, skips records
 * that already point to versioned optimized WebP variants, generates variants via
 * ImageOptimizationService, uploads them to RustFS with immutable caching, and
 * updates the DB references while preserving the original objects.
 *
 * Usage:
 *   node scripts/migrate-images.js [--dry-run] [--limit=N] [--entity=profiles|artists|tracks]
 */

import './load-env.js';
import { query, pool } from '../src/database/pool.js';
import {
  ImageOptimizationService,
  isOptimizedVariantUrl,
} from '../src/storage/image-optimization.service.js';
import { isRustFSAvailable, getStorageBaseUrl } from '../src/storage/rustfs.js';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const limitArg = args.find((a) => a.startsWith('--limit='));
const LIMIT = limitArg ? Math.max(1, parseInt(limitArg.split('=')[1], 10)) : null;
const entityArg = args.find((a) => a.startsWith('--entity='));
const TARGET_ENTITY = entityArg ? entityArg.split('=')[1] : 'all';

const ENTITIES = [
  {
    name: 'profiles',
    table: 'profiles',
    idCol: 'user_id',
    urlCol: 'avatar_url',
    category: 'user-avatar',
  },
  {
    name: 'artists',
    table: 'artists',
    idCol: 'id',
    urlCol: 'avatar_url',
    category: 'artist-avatar',
  },
  {
    name: 'tracks',
    table: 'tracks',
    idCol: 'id',
    urlCol: 'cover_url',
    category: 'track-cover',
  },
];

function resolveFetchUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const base = getStorageBaseUrl().replace(/\/$/, '');
  const rel = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${base}${rel}`;
}

async function downloadImage(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timeout);
  }
}

async function migrateEntity(config, optimizer) {
  const limitClause = LIMIT ? `LIMIT ${LIMIT}` : '';
  const { rows } = await query(
    `SELECT ${config.idCol} AS id, ${config.urlCol} AS url
     FROM ${config.table}
     WHERE ${config.urlCol} IS NOT NULL AND TRIM(${config.urlCol}) <> ''
     ORDER BY ${config.idCol} ASC
     ${limitClause}`,
  );

  const stats = {
    entity: config.name,
    scanned: rows.length,
    migrated: 0,
    skipped: 0,
    failed: 0,
  };

  for (const row of rows) {
    if (isOptimizedVariantUrl(row.url)) {
      stats.skipped += 1;
      continue;
    }

    const fetchUrl = resolveFetchUrl(row.url);
    if (!fetchUrl) {
      stats.skipped += 1;
      continue;
    }

    if (DRY_RUN) {
      console.log(`[dry-run] ${config.name}/${row.id}: would optimize ${fetchUrl}`);
      stats.migrated += 1;
      continue;
    }

    try {
      const buffer = await downloadImage(fetchUrl);
      const uploaded = await optimizer.processAndUpload(buffer, {
        category: config.category,
        entityId: row.id,
      });

      await query(
        `UPDATE ${config.table}
         SET ${config.urlCol} = $1, updated_at = now()
         WHERE ${config.idCol} = $2`,
        [uploaded.primaryUrl, row.id],
      );

      stats.migrated += 1;
      console.log(
        `[ok] ${config.name}/${row.id} -> ${uploaded.primaryUrl} (${Object.keys(uploaded.variants).length} WebP variants + original)`,
      );
    } catch (err) {
      stats.failed += 1;
      console.error(`[err] ${config.name}/${row.id}: ${err.message}`);
    }
  }

  return stats;
}

async function main() {
  console.log(
    `Image Migration starting (dryRun=${DRY_RUN}, entity=${TARGET_ENTITY}, limit=${LIMIT ?? 'all'})`,
  );

  if (!DRY_RUN) {
    const alive = await isRustFSAvailable();
    if (!alive) {
      console.error('RustFS is not reachable. Start RustFS before running image migration.');
      process.exitCode = 1;
      return;
    }
  }

  const optimizer = new ImageOptimizationService();
  const targets =
    TARGET_ENTITY === 'all'
      ? ENTITIES
      : ENTITIES.filter((e) => e.name === TARGET_ENTITY);

  if (targets.length === 0) {
    console.error(`Unknown --entity="${TARGET_ENTITY}". Use profiles, artists, tracks, or all.`);
    process.exitCode = 1;
    return;
  }

  const summary = [];
  for (const target of targets) {
    summary.push(await migrateEntity(target, optimizer));
  }

  console.log('\nMigration Summary:');
  console.table(summary);
}

main()
  .catch((err) => {
    console.error('Migration aborted:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
