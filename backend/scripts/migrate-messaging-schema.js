#!/usr/bin/env node
/**
 * Idempotent PostgreSQL Schema Migration for Real-time Messaging
 *
 * Safely creates `conversations`, `conversation_participants`, and `messages`
 * tables along with all foreign keys, constraints, and indexes.
 *
 * Usage:
 *   node scripts/migrate-messaging-schema.js [--url postgres://...]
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
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_pair_key TEXT UNIQUE,
  last_message_id UUID,
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversations_last_message_at
  ON conversations (last_message_at DESC NULLS LAST, updated_at DESC);

CREATE TABLE IF NOT EXISTS conversation_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ,
  last_read_message_id UUID,
  marked_unread BOOLEAN NOT NULL DEFAULT FALSE,
  is_muted BOOLEAN NOT NULL DEFAULT FALSE,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  cleared_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conversation_participants_user
  ON conversation_participants (user_id, is_archived, is_pinned);

CREATE INDEX IF NOT EXISTS idx_conversation_participants_conversation
  ON conversation_participants (conversation_id);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_type TEXT NOT NULL DEFAULT 'TEXT' CHECK (message_type IN ('TEXT', 'TRACK', 'PLAYLIST', 'ARTIST')),
  content TEXT NOT NULL DEFAULT '',
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  reply_to_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  deleted_for_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON messages (conversation_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_sender
  ON messages (sender_id);

CREATE INDEX IF NOT EXISTS idx_messages_reply_to
  ON messages (reply_to_message_id)
  WHERE reply_to_message_id IS NOT NULL;
`;

async function migrateMessagingSchema({ connectionUrl = null } = {}) {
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
  migrateMessagingSchema({ connectionUrl })
    .then(() => {
      console.log('[DB Migrate Messaging] Messaging schema is up to date.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[DB Migrate Messaging] Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { migrateMessagingSchema, MIGRATION_SQL };
