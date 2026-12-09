-- 0020_create_premium_subscription_system.sql
-- Normalized schema for Premium Subscriptions, Entitlements, MoMo/VietQR Payments,
-- Family Groups, and Student Verifications.

-- 1. Subscription Plans (database-driven pricing & configuration)
CREATE TABLE IF NOT EXISTS subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE, -- 'free', 'individual', 'student', 'family'
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  plan_type TEXT NOT NULL CHECK (plan_type IN ('free', 'individual', 'student', 'family')),
  monthly_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  annual_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'VND',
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

-- 2. Subscription Features catalog & Plan-Feature mapping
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

-- 3. User Subscriptions (lifecycle & entitlement source of truth)
CREATE TABLE IF NOT EXISTS user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  pending_plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('Pending', 'Active', 'Expired', 'Cancelled', 'PastDue', 'Suspended')),
  billing_interval TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_interval IN ('monthly', 'annual')),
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
  ON user_subscriptions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_end_date
  ON user_subscriptions (end_date)
  WHERE status IN ('Active', 'Cancelled');
-- Enforce at most one Active subscription per user
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_subscriptions_one_active
  ON user_subscriptions (user_id)
  WHERE status = 'Active';

-- 4. Subscription History (immutable audit trail)
CREATE TABLE IF NOT EXISTS subscription_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES user_subscriptions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL, -- created, activated, upgraded, downgraded, cancelled, renewed, reactivated, expired, suspended
  previous_status TEXT,
  new_status TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscription_history_user
  ON subscription_history (user_id, created_at DESC);

-- 5. Payments (MoMo & VietQR Bank Transfer)
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES user_subscriptions(id) ON DELETE SET NULL,
  plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
  billing_interval TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_interval IN ('monthly', 'annual')),
  provider TEXT NOT NULL CHECK (provider IN ('momo', 'bank_transfer')),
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
  ON payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status_expires
  ON payments (status, expires_at);

-- 6. Payment Transactions (detailed ledger for attempts, reconciliations, refunds)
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
  ON payment_transactions (payment_id, created_at DESC);

-- 7. Payment Webhook Events (idempotent replay protection)
CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Family Groups, Members & Invitations
CREATE TABLE IF NOT EXISTS family_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES user_subscriptions(id) ON DELETE SET NULL,
  name TEXT NOT NULL DEFAULT 'My Family',
  max_members INT NOT NULL DEFAULT 6,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS family_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, -- prevents multiple simultaneous family memberships
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_members_family
  ON family_members (family_id);

CREATE TABLE IF NOT EXISTS family_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  invited_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Expired', 'Revoked')),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_invitations_family
  ON family_invitations (family_id, status);

-- 9. Student Verifications
CREATE TABLE IF NOT EXISTS student_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  school_name TEXT NOT NULL,
  student_id_number TEXT NOT NULL,
  student_email TEXT,
  document_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Verified', 'Rejected', 'Expired')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_student_verifications_user
  ON student_verifications (user_id, created_at DESC);

-- 10. Premium-exclusive flag on tracks for backend entitlement enforcement
ALTER TABLE tracks
  ADD COLUMN IF NOT EXISTS is_premium_only BOOLEAN NOT NULL DEFAULT FALSE;

-- 11. Seed canonical subscription features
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

-- 12. Seed default subscription plans (VND)
INSERT INTO subscription_plans (
  code, name, description, plan_type,
  monthly_price, annual_price, currency,
  discount_percent, discount_label, max_family_members,
  requires_student_verification, is_active, display_order, features_json
) VALUES
  (
    'free', 'Free',
    'Standard music streaming with ads and standard audio quality.',
    'free', 0, 0, 'VND', 0, NULL, 1, FALSE, TRUE, 0,
    '[]'::jsonb
  ),
  (
    'individual', 'Premium Individual',
    'Ad-free listening, lossless audio, unlimited skips, and exclusive content for 1 account.',
    'individual', 59000, 590000, 'VND', 17, 'Save 2 months annually', 1, FALSE, TRUE, 1,
    '["AD_FREE","HIGH_AUDIO_QUALITY","LOSSLESS_AUDIO","UNLIMITED_SKIPS","OFFLINE_DOWNLOAD","BACKGROUND_PLAYBACK","PREMIUM_CONTENT","EXCLUSIVE_PLAYLISTS"]'::jsonb
  ),
  (
    'student', 'Premium Student',
    'All Premium Individual benefits at 50% off for verified university and college students.',
    'student', 29500, 295000, 'VND', 50, '50% Student Discount', 1, TRUE, TRUE, 2,
    '["AD_FREE","HIGH_AUDIO_QUALITY","LOSSLESS_AUDIO","UNLIMITED_SKIPS","OFFLINE_DOWNLOAD","BACKGROUND_PLAYBACK","PREMIUM_CONTENT","EXCLUSIVE_PLAYLISTS"]'::jsonb
  ),
  (
    'family', 'Premium Family',
    'Up to 6 independent Premium accounts under one bill with family management.',
    'family', 89000, 890000, 'VND', 17, 'Up to 6 accounts', 6, FALSE, TRUE, 3,
    '["AD_FREE","HIGH_AUDIO_QUALITY","LOSSLESS_AUDIO","UNLIMITED_SKIPS","OFFLINE_DOWNLOAD","BACKGROUND_PLAYBACK","PREMIUM_CONTENT","EXCLUSIVE_PLAYLISTS"]'::jsonb
  )
ON CONFLICT (code) DO NOTHING;

-- 13. Map Premium features to all Premium plans
INSERT INTO subscription_plan_features (plan_id, feature_code)
SELECT p.id, f.code
FROM subscription_plans p
CROSS JOIN subscription_features f
WHERE p.plan_type IN ('individual', 'student', 'family')
ON CONFLICT DO NOTHING;
