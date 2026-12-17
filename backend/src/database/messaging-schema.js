import { query } from './pool';

/**
 * Idempotent additive schema migration for Real-time Messaging.
 * Runs safely at startup on both fresh and existing databases without dropping data.
 */
export async function ensureMessagingSchema() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS conversations (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       participant_pair_key TEXT UNIQUE,
       last_message_id UUID,
       last_message_at TIMESTAMPTZ,
       created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_conversations_last_message_at
       ON conversations (last_message_at DESC NULLS LAST, updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS conversation_participants (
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
     )`,
    `CREATE INDEX IF NOT EXISTS idx_conversation_participants_user
       ON conversation_participants (user_id, is_archived, is_pinned)`,
    `CREATE INDEX IF NOT EXISTS idx_conversation_participants_conversation
       ON conversation_participants (conversation_id)`,
    `CREATE TABLE IF NOT EXISTS messages (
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
     )`,
    // Upgrade legacy messages tables that existed before conversations were introduced
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS message_type TEXT NOT NULL DEFAULT 'TEXT'`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_message_id UUID REFERENCES messages(id) ON DELETE SET NULL`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_for_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
    `ALTER TABLE messages ALTER COLUMN receiver_id DROP NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
       ON messages (conversation_id, created_at DESC, id DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_messages_sender
       ON messages (sender_id)`,
    `CREATE INDEX IF NOT EXISTS idx_messages_reply_to
       ON messages (reply_to_message_id)
       WHERE reply_to_message_id IS NOT NULL`,
  ];

  for (const sql of statements) {
    try {
      await query(sql);
    } catch (err) {
      console.warn('[DB] Messaging schema statement skipped:', err?.message || err);
    }
  }
}
