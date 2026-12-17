import { query } from './pool';

/**
 * Idempotent additive schema migration for Admin Music Analytics & Content Management.
 * Each statement runs independently so a missing optional table never blocks other upgrades.
 */
export async function ensureAnalyticsSchema() {
  const statements = [
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_premium BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bio TEXT`,
    `ALTER TABLE profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
    `ALTER TABLE profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS avatar_url TEXT`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS bio TEXT`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS genre TEXT`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
    `ALTER TABLE artists ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
    `ALTER TABLE tracks ADD COLUMN IF NOT EXISTS genre TEXT`,
    `ALTER TABLE tracks ADD COLUMN IF NOT EXISTS is_premium_only BOOLEAN NOT NULL DEFAULT FALSE`,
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
    // Ensure OAuth & session security tables exist on upgraded databases
    `CREATE TABLE IF NOT EXISTS user_oauth_accounts (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       provider TEXT NOT NULL CHECK (provider IN ('google', 'github')),
       provider_user_id TEXT NOT NULL,
       email TEXT,
       email_verified BOOLEAN NOT NULL DEFAULT FALSE,
       created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       UNIQUE (provider, provider_user_id)
     )`,
    `CREATE INDEX IF NOT EXISTS idx_user_oauth_accounts_user ON user_oauth_accounts(user_id)`,
    `CREATE TABLE IF NOT EXISTS user_sessions (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       family_id UUID NOT NULL,
       token_hash TEXT NOT NULL UNIQUE,
       ip_address TEXT,
       user_agent TEXT,
       expires_at TIMESTAMPTZ NOT NULL,
       revoked_at TIMESTAMPTZ,
       replaced_by UUID,
       created_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_at)`,
    `CREATE INDEX IF NOT EXISTS idx_user_sessions_family ON user_sessions(family_id)`,
    // Playback completion percentage & daily summary table for Artist Analytics
    `ALTER TABLE listening_events ADD COLUMN IF NOT EXISTS completion_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0`,
    `CREATE TABLE IF NOT EXISTS track_daily_analytics (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       track_id UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
       analytics_date DATE NOT NULL,
       total_plays INT NOT NULL DEFAULT 0,
       qualified_plays INT NOT NULL DEFAULT 0,
       unique_listeners INT NOT NULL DEFAULT 0,
       anonymous_sessions INT NOT NULL DEFAULT 0,
       total_listening_time BIGINT NOT NULL DEFAULT 0,
       likes INT NOT NULL DEFAULT 0,
       playlist_additions INT NOT NULL DEFAULT 0,
       completed_plays INT NOT NULL DEFAULT 0,
       skipped_plays INT NOT NULL DEFAULT 0,
       updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       UNIQUE (track_id, analytics_date)
     )`,
    `CREATE INDEX IF NOT EXISTS idx_track_daily_analytics_track_date ON track_daily_analytics(track_id, analytics_date DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_track_daily_analytics_date ON track_daily_analytics(analytics_date DESC)`,
    // Discount & Promotion Management tables + additive payment columns
    `ALTER TABLE payments ADD COLUMN IF NOT EXISTS original_amount NUMERIC(14, 2)`,
    `ALTER TABLE payments ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE payments ADD COLUMN IF NOT EXISTS discount_id UUID`,
    `ALTER TABLE payments ADD COLUMN IF NOT EXISTS discount_code TEXT`,
    `CREATE TABLE IF NOT EXISTS discounts (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       code TEXT NOT NULL UNIQUE,
       description TEXT NOT NULL DEFAULT '',
       discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
       discount_value NUMERIC(14, 2) NOT NULL CHECK (discount_value > 0),
       min_purchase_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (min_purchase_amount >= 0),
       max_discount_amount NUMERIC(14, 2) CHECK (max_discount_amount IS NULL OR max_discount_amount >= 0),
       max_total_redemptions INT CHECK (max_total_redemptions IS NULL OR max_total_redemptions > 0),
       max_redemptions_per_user INT DEFAULT 1 CHECK (max_redemptions_per_user IS NULL OR max_redemptions_per_user > 0),
       starts_at TIMESTAMPTZ,
       expires_at TIMESTAMPTZ,
       is_active BOOLEAN NOT NULL DEFAULT TRUE,
       is_archived BOOLEAN NOT NULL DEFAULT FALSE,
       first_time_only BOOLEAN NOT NULL DEFAULT FALSE,
       applicable_products JSONB NOT NULL DEFAULT '["premium_monthly","premium_yearly"]'::jsonb,
       created_by UUID REFERENCES users(id) ON DELETE SET NULL,
       created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_discounts_code ON discounts(code)`,
    `CREATE INDEX IF NOT EXISTS idx_discounts_active_window ON discounts(is_active, is_archived, starts_at, expires_at)`,
    `CREATE TABLE IF NOT EXISTS discount_redemptions (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       discount_id UUID NOT NULL REFERENCES discounts(id) ON DELETE RESTRICT,
       user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       payment_id UUID UNIQUE REFERENCES payments(id) ON DELETE SET NULL,
       subscription_id UUID REFERENCES user_subscriptions(id) ON DELETE SET NULL,
       status TEXT NOT NULL CHECK (status IN ('reserved', 'confirmed', 'released', 'expired')),
       original_amount NUMERIC(14, 2) NOT NULL CHECK (original_amount >= 0),
       discount_amount NUMERIC(14, 2) NOT NULL CHECK (discount_amount >= 0),
       final_amount NUMERIC(14, 2) NOT NULL CHECK (final_amount >= 0),
       currency TEXT NOT NULL DEFAULT 'VND',
       reserved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       reservation_expires_at TIMESTAMPTZ NOT NULL,
       confirmed_at TIMESTAMPTZ,
       released_at TIMESTAMPTZ,
       release_reason TEXT,
       created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_discount_redemptions_discount_status ON discount_redemptions(discount_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_discount_redemptions_discount_user ON discount_redemptions(discount_id, user_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_discount_redemptions_reserved_exp ON discount_redemptions(status, reservation_expires_at) WHERE status = 'reserved'`,
  ];

  for (const sql of statements) {
    try {
      await query(sql);
    } catch (err) {
      console.warn('[DB] Analytics schema statement skipped:', err?.message || err);
    }
  }
}
