#!/usr/bin/env node
/**
 * Idempotent PostgreSQL Schema Migration for Music Reporting & Content Moderation
 *
 * Usage:
 *   node scripts/migrate-reporting-schema.js [--url postgres://...]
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
CREATE TABLE IF NOT EXISTS music_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  track_id UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (
    category IN (
      'COPYRIGHT_INFRINGEMENT',
      'UNAUTHORIZED_UPLOAD',
      'INCORRECT_ARTIST_ATTRIBUTION',
      'INCORRECT_METADATA',
      'DUPLICATE_TRACK',
      'BROKEN_AUDIO',
      'INAPPROPRIATE_CONTENT',
      'SPAM_MISLEADING',
      'OTHER'
    )
  ),
  description TEXT NOT NULL DEFAULT '',
  rights_claim_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED', 'DISMISSED')
  ),
  resolution_summary TEXT,
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_music_reports_track ON music_reports(track_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_music_reports_reporter ON music_reports(reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_music_reports_status ON music_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_music_reports_category ON music_reports(category, created_at DESC);

CREATE TABLE IF NOT EXISTS music_report_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES music_reports(id) ON DELETE CASCADE,
  admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT,
  internal_note TEXT,
  artist_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_music_report_actions_report ON music_report_actions(report_id, created_at DESC);

CREATE TABLE IF NOT EXISTS track_moderations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  track_id UUID NOT NULL UNIQUE REFERENCES tracks(id) ON DELETE CASCADE,
  moderation_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    moderation_status IN ('ACTIVE', 'DISABLED', 'REMOVED')
  ),
  reason TEXT,
  disabled_at TIMESTAMPTZ,
  disabled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  restored_at TIMESTAMPTZ,
  restored_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_track_moderations_status ON track_moderations(moderation_status);

CREATE TABLE IF NOT EXISTS artist_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artist_id UUID NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  track_id UUID REFERENCES tracks(id) ON DELETE SET NULL,
  report_id UUID REFERENCES music_reports(id) ON DELETE SET NULL,
  notification_type TEXT NOT NULL CHECK (
    notification_type IN (
      'REPORT_ATTENTION',
      'INFO_REQUESTED',
      'TRACK_DISABLED',
      'DECISION_FINALIZED',
      'TRACK_RESTORED'
    )
  ),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_artist_notifications_user ON artist_notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_artist_notifications_artist ON artist_notifications(artist_id, created_at DESC);
`;

async function migrateReportingSchema({ connectionUrl = null } = {}) {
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
  migrateReportingSchema({ connectionUrl })
    .then(() => {
      console.log('[DB Migrate Reporting] Music reporting schema is up to date.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[DB Migrate Reporting] Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { migrateReportingSchema, MIGRATION_SQL };
