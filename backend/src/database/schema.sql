-- =============================================================================
-- Resonance Music Streaming Platform — Canonical PostgreSQL Schema
-- =============================================================================
-- This file represents the complete database schema for a fresh installation.
-- Do NOT run DROP TABLE statements here. Use `node src/database/initialize.js`
-- to safely initialize an empty database.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Enum Types
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'role_type') THEN
    CREATE TYPE role_type AS ENUM ('listener', 'artist', 'admin', 'moderator');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'provider_type') THEN
    CREATE TYPE provider_type AS ENUM ('local', 'google');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'subscription_status') THEN
    CREATE TYPE subscription_status AS ENUM ('active', 'expired', 'cancelled');
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. Users, Profiles, Sessions & Auth Security Tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password TEXT,
  role role_type NOT NULL DEFAULT 'listener',
  provider provider_type NOT NULL DEFAULT 'local',
  token TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_premium BOOLEAN NOT NULL DEFAULT FALSE,
  is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
  suspended_at TIMESTAMPTZ,
  suspension_reason TEXT,
  suspended_by UUID,
  password_changed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name TEXT,
  bio TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  expired_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_resets_token ON password_resets(token);
CREATE INDEX IF NOT EXISTS idx_password_resets_email ON password_resets(email);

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

CREATE TABLE IF NOT EXISTS user_oauth_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'github')),
  provider_user_id TEXT NOT NULL,
  email TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_oauth_accounts_user
  ON user_oauth_accounts(user_id);

CREATE TABLE IF NOT EXISTS user_sessions (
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
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user
  ON user_sessions(user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_user_sessions_family
  ON user_sessions(family_id);

-- -----------------------------------------------------------------------------
-- 3. Music Catalog: Artists, Albums, Tracks, Playlists & Engagement
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS artists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  avatar_url TEXT,
  bio TEXT,
  genre TEXT,
  is_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_artists_user_id ON artists(user_id);

CREATE TABLE IF NOT EXISTS albums (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artist_id UUID NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  cover_url TEXT,
  release_date TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden', 'removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_albums_artist ON albums(artist_id);

CREATE TABLE IF NOT EXISTS tracks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id UUID REFERENCES albums(id) ON DELETE SET NULL,
  artist_id UUID NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  genre TEXT,
  audio_url TEXT NOT NULL,
  cover_url TEXT,
  track_number INT,
  duration INT NOT NULL DEFAULT 0,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden', 'removed')),
  is_premium_only BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album_id);
CREATE INDEX IF NOT EXISTS idx_tracks_artist_id ON tracks(artist_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracks_album_track_number
  ON tracks(album_id, track_number)
  WHERE album_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_likes_tracks (
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  track_id UUID REFERENCES tracks(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id)
);

CREATE TABLE IF NOT EXISTS user_follow_artists (
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  artist_id UUID REFERENCES artists(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, artist_id)
);

CREATE TABLE IF NOT EXISTS playlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reported', 'hidden', 'removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_playlist_owner ON playlists(owner_id);

CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id UUID REFERENCES playlists(id) ON DELETE CASCADE,
  track_id UUID REFERENCES tracks(id) ON DELETE CASCADE,
  position INT NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (playlist_id, track_id)
);

CREATE TABLE IF NOT EXISTS playback_progress (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  track_id UUID REFERENCES tracks(id) ON DELETE SET NULL,
  progress_seconds INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS listening_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  track_id UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  playlist_id UUID REFERENCES playlists(id) ON DELETE SET NULL,
  session_id TEXT,
  event_type TEXT NOT NULL DEFAULT 'stream_qualified' CHECK (event_type IN ('play_start', 'stream_qualified', 'progress', 'complete', 'skip')),
  listened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  listen_duration INT NOT NULL DEFAULT 0,
  playback_position INT NOT NULL DEFAULT 0,
  track_duration INT NOT NULL DEFAULT 0,
  is_qualified_stream BOOLEAN NOT NULL DEFAULT TRUE,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  skipped BOOLEAN NOT NULL DEFAULT FALSE,
  dedupe_key TEXT
);

CREATE INDEX IF NOT EXISTS idx_listening_user ON listening_events(user_id);
CREATE INDEX IF NOT EXISTS idx_listening_track ON listening_events(track_id);
CREATE INDEX IF NOT EXISTS idx_listening_listened_at ON listening_events(listened_at DESC);
CREATE INDEX IF NOT EXISTS idx_listening_track_time ON listening_events(track_id, listened_at DESC);
CREATE INDEX IF NOT EXISTS idx_listening_user_time ON listening_events(user_id, listened_at DESC);
CREATE INDEX IF NOT EXISTS idx_listening_playlist_time ON listening_events(playlist_id, listened_at DESC) WHERE playlist_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_listening_session ON listening_events(session_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_listening_dedupe ON listening_events(dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL DEFAULT 'admin',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created_at ON admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_actor ON admin_audit_logs(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_action ON admin_audit_logs(action, created_at DESC);

CREATE TABLE IF NOT EXISTS track_stats (
  track_id UUID PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  play_count BIGINT NOT NULL DEFAULT 0,
  last_played_at TIMESTAMPTZ
);

-- -----------------------------------------------------------------------------
-- 4. Subscriptions, Entitlements & Payments (Single Premium Plan: Monthly/Yearly)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date DATE NOT NULL,
  end_date DATE,
  status subscription_status NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  plan_type TEXT NOT NULL CHECK (plan_type IN ('free', 'individual', 'student', 'family', 'premium')),
  price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  monthly_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  annual_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  duration_months INT NOT NULL DEFAULT 1,
  currency TEXT NOT NULL DEFAULT 'VND',
  billing_interval TEXT NOT NULL DEFAULT 'monthly',
  discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
  discount_label TEXT,
  max_family_members INT NOT NULL DEFAULT 1,
  requires_student_verification BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INT NOT NULL DEFAULT 0,
  features_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscription_features (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS subscription_plan_features (
  plan_id UUID NOT NULL REFERENCES subscription_plans(id) ON DELETE CASCADE,
  feature_code TEXT NOT NULL REFERENCES subscription_features(code) ON DELETE CASCADE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (plan_id, feature_code)
);

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  pending_plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('Pending', 'Active', 'Expired', 'Cancelled', 'PastDue', 'Suspended')),
  billing_interval TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_interval IN ('monthly', 'yearly', 'annual')),
  amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'VND',
  auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
  start_date TIMESTAMPTZ,
  end_date TIMESTAMPTZ,
  next_billing_date TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  suspended_at TIMESTAMPTZ,
  suspension_reason TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_subscriptions_user_status
  ON user_subscriptions(user_id, status);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_end_date
  ON user_subscriptions(end_date)
  WHERE status IN ('Active', 'Cancelled');
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_subscriptions_one_active
  ON user_subscriptions(user_id)
  WHERE status = 'Active';

CREATE TABLE IF NOT EXISTS subscription_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES user_subscriptions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscription_history_user
  ON subscription_history(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES user_subscriptions(id) ON DELETE SET NULL,
  plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
  billing_interval TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_interval IN ('monthly', 'yearly', 'annual')),
  provider TEXT NOT NULL CHECK (provider IN ('momo', 'sepay', 'vnpay', 'bank_transfer')),
  status TEXT NOT NULL CHECK (status IN ('Pending', 'Processing', 'Succeeded', 'Failed', 'Cancelled', 'Expired', 'Refunded', 'PartiallyRefunded')),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
  refunded_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'VND',
  reference_code TEXT NOT NULL UNIQUE,
  idempotency_key TEXT UNIQUE,
  provider_order_id TEXT,
  provider_trans_id TEXT,
  checkout_url TEXT,
  qr_code_url TEXT,
  bank_info JSONB,
  description TEXT NOT NULL DEFAULT '',
  failure_reason TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_user_created
  ON payments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status_expires
  ON payments(status, expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_provider_trans_id
  ON payments(provider, provider_trans_id)
  WHERE provider_trans_id IS NOT NULL AND provider_trans_id <> '';

CREATE TABLE IF NOT EXISTS payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('charge', 'callback', 'reconciliation', 'refund')),
  provider TEXT NOT NULL,
  provider_trans_id TEXT,
  amount NUMERIC(14, 2) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'VND',
  status TEXT NOT NULL,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_payment
  ON payment_transactions(payment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 5. Encrypted Database Backup Metadata Ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS database_backups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  database_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_size BIGINT NOT NULL DEFAULT 0,
  sha256_hash TEXT NOT NULL,
  plaintext_sha256 TEXT,
  encryption_alg TEXT NOT NULL DEFAULT 'aes-256-gcm',
  iv_hex TEXT NOT NULL,
  auth_tag_hex TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Completed', 'Verified', 'Failed', 'Pruned')),
  triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  error_message TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_database_backups_created
  ON database_backups(created_at DESC);

-- -----------------------------------------------------------------------------
-- 5b. Artist Registration Applications
-- -----------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_artist_applications_user_id
  ON artist_applications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_artist_applications_status
  ON artist_applications (status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_artist_applications_one_pending_per_user
  ON artist_applications (user_id)
  WHERE status = 'pending';

-- -----------------------------------------------------------------------------
-- 5c. Fine-Grained RBAC Permissions & User Moderation Violations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role TEXT NOT NULL,
  permission_code TEXT NOT NULL,
  granted BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (role, permission_code)
);

CREATE TABLE IF NOT EXISTS user_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_code TEXT NOT NULL,
  effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission_code)
);

CREATE INDEX IF NOT EXISTS idx_user_permissions_user
  ON user_permissions (user_id);

CREATE TABLE IF NOT EXISTS user_violations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL DEFAULT 'moderator',
  action_type TEXT NOT NULL CHECK (action_type IN ('warning', 'suspend', 'restore')),
  reason TEXT NOT NULL,
  report_id UUID,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_violations_user
  ON user_violations (user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 5c. Real-time Messaging System (Conversations, Participants, Messages)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 5d. Music Reporting, Content Moderation & Artist Notifications
-- -----------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_music_report_actions_report
  ON music_report_actions(report_id, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_track_moderations_status
  ON track_moderations(moderation_status);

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

CREATE INDEX IF NOT EXISTS idx_artist_notifications_user
  ON artist_notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_artist_notifications_artist
  ON artist_notifications(artist_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 6. Canonical Seed Data (Idempotent)
-- -----------------------------------------------------------------------------
INSERT INTO subscription_features (code, name, description) VALUES
  ('AD_FREE', 'Ad-Free Listening', 'Enjoy uninterrupted music with zero advertisements'),
  ('HIGH_AUDIO_QUALITY', 'High Audio Quality', 'Stream up to 320 kbps high-bitrate audio'),
  ('LOSSLESS_AUDIO', 'Lossless Audio', 'Studio-grade FLAC / lossless streaming where supported'),
  ('UNLIMITED_SKIPS', 'Unlimited Skips', 'Skip tracks freely without hourly limits'),
  ('OFFLINE_DOWNLOAD', 'Offline Downloads', 'Save tracks and playlists for offline playback'),
  ('BACKGROUND_PLAYBACK', 'Background Playback', 'Seamless continuous background playback'),
  ('PREMIUM_CONTENT', 'Premium Exclusive Content', 'Unlock Premium-only tracks and early releases'),
  ('EXCLUSIVE_PLAYLISTS', 'Exclusive Playlists', 'Full playlist tools and curated Premium mixes')
ON CONFLICT (code) DO NOTHING;

INSERT INTO subscription_plans (
  code, name, description, plan_type,
  price, monthly_price, annual_price, duration_months,
  currency, billing_interval, discount_percent, max_family_members,
  is_active, display_order, features_json
) VALUES
  (
    'premium_monthly',
    'Premium Monthly',
    'Ad-free listening, high-quality & lossless audio, unlimited skips, background playback, and Premium-exclusive releases billed monthly.',
    'premium',
    59000, 59000, 590000, 1,
    'VND', 'monthly', 0, 1,
    TRUE, 1,
    '["AD_FREE","HIGH_AUDIO_QUALITY","LOSSLESS_AUDIO","UNLIMITED_SKIPS","OFFLINE_DOWNLOAD","BACKGROUND_PLAYBACK","PREMIUM_CONTENT","EXCLUSIVE_PLAYLISTS"]'::jsonb
  ),
  (
    'premium_yearly',
    'Premium Yearly',
    'All Premium features billed once a year with annual savings.',
    'premium',
    590000, 59000, 590000, 12,
    'VND', 'yearly', 17, 1,
    TRUE, 2,
    '["AD_FREE","HIGH_AUDIO_QUALITY","LOSSLESS_AUDIO","UNLIMITED_SKIPS","OFFLINE_DOWNLOAD","BACKGROUND_PLAYBACK","PREMIUM_CONTENT","EXCLUSIVE_PLAYLISTS"]'::jsonb
  )
ON CONFLICT (code) DO NOTHING;

INSERT INTO subscription_plan_features (plan_id, feature_code)
SELECT p.id, f.code
FROM subscription_plans p
CROSS JOIN subscription_features f
WHERE p.code IN ('premium_monthly', 'premium_yearly')
ON CONFLICT DO NOTHING;

