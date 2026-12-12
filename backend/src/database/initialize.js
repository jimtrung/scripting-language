#!/usr/bin/env node
/**
 * Explicit, Safe PostgreSQL Schema Initializer
 *
 * Initializes a fresh empty PostgreSQL database from `schema.sql`.
 * Safety guarantees:
 *   - NEVER drops tables or resets existing data.
 *   - Detects if the database is already initialized (exits safely with no-op).
 *   - Fails safely if the database is in an inconsistent / partial state.
 *   - Executes inside a single PostgreSQL transaction (all-or-nothing).
 *
 * Usage:
 *   node src/database/initialize.js
 *   node src/database/initialize.js --check
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
} catch {
  // dotenv optional if environment variables are injected by container/host
}

const REQUIRED_TABLES = [
  'users',
  'profiles',
  'refresh_tokens',
  'password_resets',
  'user_two_factor',
  'user_recovery_codes',
  'user_oauth_accounts',
  'user_sessions',
  'artists',
  'albums',
  'tracks',
  'user_likes_tracks',
  'user_follow_artists',
  'playlists',
  'playlist_tracks',
  'playback_progress',
  'listening_events',
  'track_stats',
  'subscriptions',
  'subscription_plans',
  'subscription_features',
  'subscription_plan_features',
  'user_subscriptions',
  'subscription_history',
  'payments',
  'payment_transactions',
  'payment_webhook_events',
  'database_backups',
  'artist_applications',
];

function buildClientConfig(overrideUrl = null) {
  const connUrl = overrideUrl || process.env.DATABASE_URL;
  if (connUrl) {
    return { connectionString: connUrl };
  }
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number.parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_NAME || 'scripting-language',
    user: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || '',
  };
}

async function inspectExistingTables(client) {
  const res = await client.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
  );
  return new Set(res.rows.map((r) => r.table_name));
}

async function initializeDatabase({
  connectionUrl = null,
  checkOnly = false,
  schemaPath = path.join(__dirname, 'schema.sql'),
} = {}) {
  const client = new Client(buildClientConfig(connectionUrl));
  await client.connect();

  try {
    const existing = await inspectExistingTables(client);
    // Ignore legacy migration tracking table if upgrading an existing installation
    const appExisting = new Set([...existing].filter((t) => t !== 'pgmigrations'));

    const missing = REQUIRED_TABLES.filter((t) => !appExisting.has(t));

    if (missing.length === 0) {
      return {
        status: 'already_initialized',
        existingCount: appExisting.size,
        missing: [],
      };
    }

    if (appExisting.size > 0 && missing.length > 0) {
      return {
        status: 'inconsistent',
        existingCount: appExisting.size,
        missing,
      };
    }

    if (checkOnly) {
      return {
        status: 'empty',
        existingCount: 0,
        missing,
      };
    }

    const sql = fs.readFileSync(schemaPath, 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }

    const after = await inspectExistingTables(client);
    const stillMissing = REQUIRED_TABLES.filter((t) => !after.has(t));
    if (stillMissing.length > 0) {
      throw new Error(
        `Schema initialization completed but missing tables: ${stillMissing.join(', ')}`,
      );
    }

    return {
      status: 'initialized',
      existingCount: after.size,
      missing: [],
    };
  } finally {
    await client.end().catch(() => {});
  }
}

if (require.main === module) {
  const checkOnly = process.argv.includes('--check');
  const urlFlagIdx = process.argv.indexOf('--url');
  const connectionUrl = urlFlagIdx !== -1 ? process.argv[urlFlagIdx + 1] : null;

  initializeDatabase({ connectionUrl, checkOnly })
    .then((result) => {
      if (result.status === 'already_initialized') {
        console.log(
          `[DB Init] Database is already initialized (${result.existingCount} tables present). No changes made.`,
        );
        process.exit(0);
      }
      if (result.status === 'initialized') {
        console.log(
          `[DB Init] Fresh database initialized successfully (${result.existingCount} tables created).`,
        );
        process.exit(0);
      }
      if (result.status === 'empty') {
        console.log('[DB Init] Database is empty and ready for initialization.');
        process.exit(0);
      }
      console.error(
        `[DB Init] Refusing to initialize: database is in a partial/inconsistent state (${result.existingCount} tables exist, missing: ${result.missing.join(', ')}).`,
      );
      process.exit(2);
    })
    .catch((err) => {
      console.error('[DB Init] Initialization failed:', err.message);
      process.exit(1);
    });
}

module.exports = {
  REQUIRED_TABLES,
  initializeDatabase,
};
