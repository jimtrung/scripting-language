import { query } from './pool';

/**
 * Idempotent additive schema migration for Admin Music Analytics & Content Management.
 * Each statement runs independently so a missing optional table never blocks other upgrades.
 */
export async function ensureAnalyticsSchema() {
  const statements = [
    `ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bio TEXT`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS bio TEXT`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS genre TEXT`,
    `ALTER TABLE albums ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published'`,
    `ALTER TABLE tracks ADD COLUMN IF NOT EXISTS genre TEXT`,
    `ALTER TABLE tracks ADD COLUMN IF NOT EXISTS file_size_bytes BIGINT NOT NULL DEFAULT 0`,
    `ALTER TABLE tracks ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published'`,
    `ALTER TABLE playlists ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS playlist_id UUID REFERENCES playlists(id) ON DELETE SET NULL`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS session_id TEXT`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'stream_qualified'`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS playback_position INT NOT NULL DEFAULT 0`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS track_duration INT NOT NULL DEFAULT 0`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS is_qualified_stream BOOLEAN NOT NULL DEFAULT TRUE`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS completed BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS skipped BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS dedupe_key TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_listening_listened_at ON listening_events(listened_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_listening_track_time ON listening_events(track_id, listened_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_listening_user_time ON listening_events(user_id, listened_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_listening_playlist_time ON listening_events(playlist_id, listened_at DESC) WHERE playlist_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_listening_session ON listening_events(session_id) WHERE session_id IS NOT NULL`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_listening_dedupe ON listening_events(dedupe_key) WHERE dedupe_key IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS admin_audit_logs (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
       actor_role TEXT NOT NULL DEFAULT 'admin',
       action TEXT NOT NULL,
       target_type TEXT NOT NULL,
       target_id TEXT,
       details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
       ip_address TEXT,
       created_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_admin_audit_created_at ON admin_audit_logs(created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_admin_audit_actor ON admin_audit_logs(actor_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_admin_audit_action ON admin_audit_logs(action, created_at DESC)`,
  ];

  for (const sql of statements) {
    try {
      await query(sql);
    } catch (err) {
      console.warn('[DB] Analytics schema statement skipped:', err?.message || err);
    }
  }
}
