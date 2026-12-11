#!/usr/bin/env node
const path = require('path');
const { Client } = require('pg');

try {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
} catch {
  // optional
}

function buildClientConfig() {
  if (process.env.DATABASE_URL) {
    return { connectionString: process.env.DATABASE_URL };
  }
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number.parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_NAME || 'scripting-language',
    user: process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_PASSWORD || '',
  };
}

async function run() {
  const client = new Client(buildClientConfig());
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      ALTER TABLE artists
        ADD COLUMN IF NOT EXISTS bio TEXT,
        ADD COLUMN IF NOT EXISTS genre TEXT;
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS artist_applications (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        stage_name TEXT NOT NULL,
        bio TEXT NOT NULL DEFAULT '',
        genre TEXT NOT NULL DEFAULT '',
        portfolio_url TEXT,
        avatar_url TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
        review_notes TEXT,
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_artist_applications_user_id
        ON artist_applications (user_id, created_at DESC);
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_artist_applications_status
        ON artist_applications (status, created_at DESC);
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_artist_applications_one_pending_per_user
        ON artist_applications (user_id)
        WHERE status = 'pending';
    `);
    await client.query('COMMIT');
    console.log('[DB] artist_applications table and artists.bio/genre columns are ready.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[DB] Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

run();
