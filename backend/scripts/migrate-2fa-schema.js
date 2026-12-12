#!/usr/bin/env node
/**
 * Idempotent PostgreSQL Schema Upgrade for TOTP 2FA
 *
 * Safely upgrades existing `user_two_factor` and `user_recovery_codes` tables
 * to include:
 *   - two_factor_enabled
 *   - two_factor_secret_encrypted (nullable until confirmed)
 *   - two_factor_confirmed_at
 *   - two_factor_pending_secret_encrypted
 *   - two_factor_last_used_step
 *   - indexes on user_two_factor and user_recovery_codes
 *
 * Safe to run repeatedly on both fresh and existing databases. Never drops data.
 *
 * Usage:
 *   node scripts/migrate-2fa-schema.js
 */
const path = require('path');
const { Client } = require('pg');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
} catch {
  // Optional in containerized environments
}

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

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS user_two_factor (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  two_factor_secret_encrypted TEXT,
  two_factor_confirmed_at TIMESTAMPTZ,
  two_factor_pending_secret_encrypted TEXT,
  two_factor_last_used_step BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'is_enabled'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'two_factor_enabled'
  ) THEN
    ALTER TABLE user_two_factor RENAME COLUMN is_enabled TO two_factor_enabled;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'secret_encrypted'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'two_factor_secret_encrypted'
  ) THEN
    ALTER TABLE user_two_factor RENAME COLUMN secret_encrypted TO two_factor_secret_encrypted;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'enrolled_at'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'two_factor_confirmed_at'
  ) THEN
    ALTER TABLE user_two_factor RENAME COLUMN enrolled_at TO two_factor_confirmed_at;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'last_used_step'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_two_factor' AND column_name = 'two_factor_last_used_step'
  ) THEN
    ALTER TABLE user_two_factor RENAME COLUMN last_used_step TO two_factor_last_used_step;
  END IF;
END
$$;

ALTER TABLE user_two_factor
  ALTER COLUMN two_factor_secret_encrypted DROP NOT NULL;

ALTER TABLE user_two_factor
  ADD COLUMN IF NOT EXISTS two_factor_pending_secret_encrypted TEXT;

CREATE INDEX IF NOT EXISTS idx_user_two_factor_enabled
  ON user_two_factor(two_factor_enabled)
  WHERE two_factor_enabled = TRUE;

CREATE TABLE IF NOT EXISTS user_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_recovery_codes_user
  ON user_recovery_codes(user_id)
  WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_recovery_codes_user_all
  ON user_recovery_codes(user_id);
`;

async function migrateTwoFactorSchema({ connectionUrl = null } = {}) {
  const client = new Client(buildClientConfig(connectionUrl));
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(MIGRATION_SQL);
    await client.query('COMMIT');
    return { status: 'migrated' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end().catch(() => {});
  }
}

if (require.main === module) {
  const urlFlagIdx = process.argv.indexOf('--url');
  const connectionUrl = urlFlagIdx !== -1 ? process.argv[urlFlagIdx + 1] : null;
  migrateTwoFactorSchema({ connectionUrl })
    .then(() => {
      console.log('[DB Migrate 2FA] TOTP 2FA schema is up to date.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[DB Migrate 2FA] Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { migrateTwoFactorSchema, MIGRATION_SQL };
