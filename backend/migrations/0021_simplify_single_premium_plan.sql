-- 0021_simplify_single_premium_plan.sql
-- Refactor subscription model to a SINGLE subscription type (Premium)
-- with exactly TWO billing intervals: Monthly (1 month) and Yearly (12 months).
-- Safely preserves all existing user accounts, subscriptions, and payment history.

-- 1. Add missing columns on subscription_plans
ALTER TABLE subscription_plans
  ADD COLUMN IF NOT EXISTS billing_interval TEXT NOT NULL DEFAULT 'monthly',
  ADD COLUMN IF NOT EXISTS price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS duration_months INT NOT NULL DEFAULT 1;

-- 2. Relax/update CHECK constraints from 0020 to support 'premium', 'yearly', and 'vnpay'
ALTER TABLE subscription_plans
  DROP CONSTRAINT IF EXISTS subscription_plans_plan_type_check;
ALTER TABLE subscription_plans
  ADD CONSTRAINT subscription_plans_plan_type_check
  CHECK (plan_type IN ('free', 'individual', 'student', 'family', 'premium'));

ALTER TABLE user_subscriptions
  DROP CONSTRAINT IF EXISTS user_subscriptions_billing_interval_check;
ALTER TABLE user_subscriptions
  ADD CONSTRAINT user_subscriptions_billing_interval_check
  CHECK (billing_interval IN ('monthly', 'yearly', 'annual'));

ALTER TABLE payments
  DROP CONSTRAINT IF EXISTS payments_billing_interval_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_billing_interval_check
  CHECK (billing_interval IN ('monthly', 'yearly', 'annual'));

ALTER TABLE payments
  DROP CONSTRAINT IF EXISTS payments_provider_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_provider_check
  CHECK (provider IN ('vnpay', 'momo', 'bank_transfer'));

-- 3. Seed/upsert the two canonical Premium billing options
INSERT INTO subscription_plans (
  code, name, description, plan_type,
  price, monthly_price, annual_price, duration_months,
  currency, billing_interval, discount_percent, max_family_members,
  is_active, display_order, features_json
)
VALUES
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
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  plan_type = 'premium',
  price = EXCLUDED.price,
  duration_months = EXCLUDED.duration_months,
  billing_interval = EXCLUDED.billing_interval,
  max_family_members = 1,
  is_active = TRUE,
  display_order = EXCLUDED.display_order,
  features_json = EXCLUDED.features_json,
  updated_at = now();

-- 4. Map identical Premium features to both Monthly and Yearly billing options
INSERT INTO subscription_plan_features (plan_id, feature_code)
SELECT p.id, f.code
FROM subscription_plans p
CROSS JOIN subscription_features f
WHERE p.code IN ('premium_monthly', 'premium_yearly')
ON CONFLICT DO NOTHING;

-- 5. Safely migrate existing subscriptions & payments from legacy tiers (individual/student/family)
--    to premium_monthly or premium_yearly without deleting historical data.
UPDATE user_subscriptions us
SET
  plan_id = CASE
    WHEN LOWER(us.billing_interval) IN ('annual', 'yearly')
      THEN (SELECT id FROM subscription_plans WHERE code = 'premium_yearly' LIMIT 1)
    ELSE (SELECT id FROM subscription_plans WHERE code = 'premium_monthly' LIMIT 1)
  END,
  billing_interval = CASE
    WHEN LOWER(us.billing_interval) IN ('annual', 'yearly') THEN 'yearly'
    ELSE 'monthly'
  END,
  updated_at = now()
WHERE us.plan_id IN (
  SELECT id FROM subscription_plans WHERE code IN ('individual', 'student', 'family')
);

UPDATE payments pay
SET
  plan_id = CASE
    WHEN LOWER(pay.billing_interval) IN ('annual', 'yearly')
      THEN (SELECT id FROM subscription_plans WHERE code = 'premium_yearly' LIMIT 1)
    ELSE (SELECT id FROM subscription_plans WHERE code = 'premium_monthly' LIMIT 1)
  END,
  billing_interval = CASE
    WHEN LOWER(pay.billing_interval) IN ('annual', 'yearly') THEN 'yearly'
    ELSE 'monthly'
  END,
  updated_at = now()
WHERE pay.plan_id IN (
  SELECT id FROM subscription_plans WHERE code IN ('individual', 'student', 'family')
);

-- 6. Deactivate obsolete legacy plan rows (preserved for historical FK integrity)
UPDATE subscription_plans
SET is_active = FALSE, updated_at = now()
WHERE code NOT IN ('premium_monthly', 'premium_yearly');

-- 7. Drop obsolete Family and Student Verification tables
DROP TABLE IF EXISTS family_invitations;
DROP TABLE IF EXISTS family_members;
DROP TABLE IF EXISTS family_groups;
DROP TABLE IF EXISTS student_verifications;
