import { sequelize, DataTypes } from '../orm';

// ---------------------------------------------------------------------------
// Core Domain Models (matching SQL migrations 0001–0022)
// ---------------------------------------------------------------------------

export const User = sequelize.define(
  'User',
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      defaultValue: DataTypes.UUIDV4,
    },
    username: { type: DataTypes.TEXT, allowNull: false, unique: true },
    email: { type: DataTypes.TEXT, allowNull: false, unique: true },
    password: { type: DataTypes.TEXT, allowNull: true },
    role: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'listener' },
    provider: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'local' },
    token: { type: DataTypes.TEXT, allowNull: true },
    is_verified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    is_premium: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    is_suspended: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    suspended_at: { type: DataTypes.DATE, allowNull: true },
    suspension_reason: { type: DataTypes.TEXT, allowNull: true },
    suspended_by: { type: DataTypes.UUID, allowNull: true },
    password_changed_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'users', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const Profile = sequelize.define(
  'Profile',
  {
    user_id: { type: DataTypes.UUID, primaryKey: true },
    name: { type: DataTypes.TEXT, allowNull: true },
    bio: { type: DataTypes.TEXT, allowNull: true },
    avatar_url: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: 'profiles', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const Artist = sequelize.define(
  'Artist',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: true },
    name: { type: DataTypes.TEXT, allowNull: false },
    avatar_url: { type: DataTypes.TEXT, allowNull: true },
    bio: { type: DataTypes.TEXT, allowNull: true },
    genre: { type: DataTypes.TEXT, allowNull: true },
    is_verified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: 'artists', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const ArtistApplication = sequelize.define(
  'ArtistApplication',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    stage_name: { type: DataTypes.TEXT, allowNull: false },
    bio: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    genre: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    portfolio_url: { type: DataTypes.TEXT, allowNull: true },
    avatar_url: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'pending' },
    reviewer_id: { type: DataTypes.UUID, allowNull: true },
    review_notes: { type: DataTypes.TEXT, allowNull: true },
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'artist_applications', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const Album = sequelize.define(
  'Album',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    artist_id: { type: DataTypes.UUID, allowNull: false },
    title: { type: DataTypes.TEXT, allowNull: false },
    cover_url: { type: DataTypes.TEXT, allowNull: true },
    release_date: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'albums', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const Track = sequelize.define(
  'Track',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    album_id: { type: DataTypes.UUID, allowNull: true },
    artist_id: { type: DataTypes.UUID, allowNull: false },
    title: { type: DataTypes.TEXT, allowNull: false },
    genre: { type: DataTypes.TEXT, allowNull: true },
    audio_url: { type: DataTypes.TEXT, allowNull: false },
    cover_url: { type: DataTypes.TEXT, allowNull: true },
    track_number: { type: DataTypes.INTEGER, allowNull: true },
    duration: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    file_size_bytes: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'published' },
    is_premium_only: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: 'tracks', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const Playlist = sequelize.define(
  'Playlist',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    name: { type: DataTypes.TEXT, allowNull: false },
    is_public: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'active' },
  },
  { tableName: 'playlists', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const PlaylistTrack = sequelize.define(
  'PlaylistTrack',
  {
    playlist_id: { type: DataTypes.UUID, primaryKey: true },
    track_id: { type: DataTypes.UUID, primaryKey: true },
    position: { type: DataTypes.INTEGER, allowNull: false },
    added_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'playlist_tracks', timestamps: false },
);

export const UserLikesTrack = sequelize.define(
  'UserLikesTrack',
  {
    user_id: { type: DataTypes.UUID, primaryKey: true },
    track_id: { type: DataTypes.UUID, primaryKey: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'user_likes_tracks', timestamps: false },
);

export const UserFollowArtist = sequelize.define(
  'UserFollowArtist',
  {
    user_id: { type: DataTypes.UUID, primaryKey: true },
    artist_id: { type: DataTypes.UUID, primaryKey: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'user_follow_artists', timestamps: false },
);

export const RefreshToken = sequelize.define(
  'RefreshToken',
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false },
    token: { type: DataTypes.TEXT, allowNull: false },
    expired_at: { type: DataTypes.DATE, allowNull: false },
    revoked_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'refresh_tokens', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const PasswordReset = sequelize.define(
  'PasswordReset',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    email: { type: DataTypes.TEXT, allowNull: false },
    token: { type: DataTypes.TEXT, allowNull: false, unique: true },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    used_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'password_resets', timestamps: false },
);

// ---------------------------------------------------------------------------
// Subscription & Payment Models
// ---------------------------------------------------------------------------

export const SubscriptionPlan = sequelize.define(
  'SubscriptionPlan',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    code: { type: DataTypes.TEXT, allowNull: false, unique: true },
    name: { type: DataTypes.TEXT, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    plan_type: { type: DataTypes.TEXT, allowNull: false },
    price: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    monthly_price: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    annual_price: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    currency: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'VND' },
    billing_interval: { type: DataTypes.TEXT, allowNull: true },
    duration_months: { type: DataTypes.INTEGER, allowNull: true },
    discount_percent: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    discount_label: { type: DataTypes.TEXT, allowNull: true },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    display_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    features_json: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  { tableName: 'subscription_plans', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const UserSubscription = sequelize.define(
  'UserSubscription',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    plan_id: { type: DataTypes.UUID, allowNull: false },
    pending_plan_id: { type: DataTypes.UUID, allowNull: true },
    status: { type: DataTypes.TEXT, allowNull: false },
    billing_interval: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'monthly' },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    currency: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'VND' },
    auto_renew: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    start_date: { type: DataTypes.DATE, allowNull: true },
    end_date: { type: DataTypes.DATE, allowNull: true },
    next_billing_date: { type: DataTypes.DATE, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    suspended_at: { type: DataTypes.DATE, allowNull: true },
    suspension_reason: { type: DataTypes.TEXT, allowNull: true },
    idempotency_key: { type: DataTypes.TEXT, allowNull: true, unique: true },
  },
  { tableName: 'user_subscriptions', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const SubscriptionFeature = sequelize.define(
  'SubscriptionFeature',
  {
    code: { type: DataTypes.TEXT, primaryKey: true },
    name: { type: DataTypes.TEXT, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
  },
  { tableName: 'subscription_features', timestamps: false },
);

export const Payment = sequelize.define(
  'Payment',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    subscription_id: { type: DataTypes.UUID, allowNull: true },
    plan_id: { type: DataTypes.UUID, allowNull: true },
    billing_interval: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'monthly' },
    provider: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.TEXT, allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    original_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    discount_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    discount_id: { type: DataTypes.UUID, allowNull: true },
    discount_code: { type: DataTypes.TEXT, allowNull: true },
    refunded_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    currency: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'VND' },
    reference_code: { type: DataTypes.TEXT, allowNull: false, unique: true },
    idempotency_key: { type: DataTypes.TEXT, allowNull: true, unique: true },
    provider_order_id: { type: DataTypes.TEXT, allowNull: true },
    provider_trans_id: { type: DataTypes.TEXT, allowNull: true },
    checkout_url: { type: DataTypes.TEXT, allowNull: true },
    qr_code_url: { type: DataTypes.TEXT, allowNull: true },
    bank_info: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    description: { type: DataTypes.TEXT, allowNull: true },
    failure_reason: { type: DataTypes.TEXT, allowNull: true },
    expires_at: { type: DataTypes.DATE, allowNull: true },
    paid_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'payments', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

// ---------------------------------------------------------------------------
// Security Hardening Models (Migration 0022)
// ---------------------------------------------------------------------------

export const UserTwoFactor = sequelize.define(
  'UserTwoFactor',
  {
    user_id: { type: DataTypes.UUID, primaryKey: true },
    two_factor_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    two_factor_secret_encrypted: { type: DataTypes.TEXT, allowNull: true },
    two_factor_confirmed_at: { type: DataTypes.DATE, allowNull: true },
    two_factor_pending_secret_encrypted: { type: DataTypes.TEXT, allowNull: true },
    two_factor_last_used_step: { type: DataTypes.BIGINT, allowNull: true },
  },
  { tableName: 'user_two_factor', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const UserRecoveryCode = sequelize.define(
  'UserRecoveryCode',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    code_hash: { type: DataTypes.TEXT, allowNull: false },
    used_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'user_recovery_codes', timestamps: false },
);

export const UserOAuthAccount = sequelize.define(
  'UserOAuthAccount',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    provider: { type: DataTypes.TEXT, allowNull: false },
    provider_user_id: { type: DataTypes.TEXT, allowNull: false },
    email: { type: DataTypes.TEXT, allowNull: true },
    email_verified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: 'user_oauth_accounts', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const UserSession = sequelize.define(
  'UserSession',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    family_id: { type: DataTypes.UUID, allowNull: false },
    token_hash: { type: DataTypes.TEXT, allowNull: false, unique: true },
    ip_address: { type: DataTypes.TEXT, allowNull: true },
    user_agent: { type: DataTypes.TEXT, allowNull: true },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    revoked_at: { type: DataTypes.DATE, allowNull: true },
    replaced_by: { type: DataTypes.UUID, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'user_sessions', timestamps: false },
);

export const DatabaseBackup = sequelize.define(
  'DatabaseBackup',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    database_name: { type: DataTypes.TEXT, allowNull: false },
    file_name: { type: DataTypes.TEXT, allowNull: false },
    file_path: { type: DataTypes.TEXT, allowNull: false },
    file_size: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    sha256_hash: { type: DataTypes.TEXT, allowNull: false },
    plaintext_sha256: { type: DataTypes.TEXT, allowNull: true },
    encryption_alg: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'aes-256-gcm' },
    iv_hex: { type: DataTypes.TEXT, allowNull: false },
    auth_tag_hex: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.TEXT, allowNull: false },
    triggered_by: { type: DataTypes.UUID, allowNull: true },
    error_message: { type: DataTypes.TEXT, allowNull: true },
    verified_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'database_backups', timestamps: false },
);

export const ListeningEvent = sequelize.define(
  'ListeningEvent',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: true },
    track_id: { type: DataTypes.UUID, allowNull: false },
    playlist_id: { type: DataTypes.UUID, allowNull: true },
    session_id: { type: DataTypes.TEXT, allowNull: true },
    event_type: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'stream_qualified' },
    listened_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    listen_duration: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    playback_position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    track_duration: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    is_qualified_stream: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    completed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    skipped: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    completion_percentage: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    dedupe_key: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: 'listening_events', timestamps: false },
);

export const TrackStat = sequelize.define(
  'TrackStat',
  {
    track_id: { type: DataTypes.UUID, primaryKey: true },
    play_count: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    last_played_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'track_stats', timestamps: false },
);

export const AdminAuditLog = sequelize.define(
  'AdminAuditLog',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    actor_id: { type: DataTypes.UUID, allowNull: true },
    actor_role: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'admin' },
    action: { type: DataTypes.TEXT, allowNull: false },
    target_type: { type: DataTypes.TEXT, allowNull: false },
    target_id: { type: DataTypes.TEXT, allowNull: true },
    details_json: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    ip_address: { type: DataTypes.TEXT, allowNull: true },
    request_id: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'admin_audit_logs', timestamps: false },
);

export const SubscriptionHistory = sequelize.define(
  'SubscriptionHistory',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    subscription_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
    plan_id: { type: DataTypes.UUID, allowNull: true },
    event_type: { type: DataTypes.TEXT, allowNull: false },
    previous_status: { type: DataTypes.TEXT, allowNull: true },
    new_status: { type: DataTypes.TEXT, allowNull: true },
    metadata: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'subscription_history', timestamps: false },
);

export const PaymentTransaction = sequelize.define(
  'PaymentTransaction',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    payment_id: { type: DataTypes.UUID, allowNull: false },
    transaction_type: { type: DataTypes.TEXT, allowNull: false },
    provider: { type: DataTypes.TEXT, allowNull: false },
    provider_trans_id: { type: DataTypes.TEXT, allowNull: true },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    currency: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'VND' },
    status: { type: DataTypes.TEXT, allowNull: false },
    raw_payload: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    created_by: { type: DataTypes.UUID, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'payment_transactions', timestamps: false },
);

export const PaymentWebhookEvent = sequelize.define(
  'PaymentWebhookEvent',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    provider: { type: DataTypes.TEXT, allowNull: false },
    event_id: { type: DataTypes.TEXT, allowNull: false, unique: true },
    payment_id: { type: DataTypes.UUID, allowNull: true },
    signature_valid: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    payload: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    processed_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'payment_webhook_events', timestamps: false },
);

export const Discount = sequelize.define(
  'Discount',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    code: { type: DataTypes.TEXT, allowNull: false, unique: true },
    description: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    discount_type: { type: DataTypes.TEXT, allowNull: false },
    discount_value: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    min_purchase_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    max_discount_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    max_total_redemptions: { type: DataTypes.INTEGER, allowNull: true },
    max_redemptions_per_user: { type: DataTypes.INTEGER, allowNull: true, defaultValue: 1 },
    starts_at: { type: DataTypes.DATE, allowNull: true },
    expires_at: { type: DataTypes.DATE, allowNull: true },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    is_archived: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    first_time_only: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    applicable_products: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: ['premium_monthly', 'premium_yearly'],
    },
    created_by: { type: DataTypes.UUID, allowNull: true },
  },
  { tableName: 'discounts', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const DiscountRedemption = sequelize.define(
  'DiscountRedemption',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    discount_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
    payment_id: { type: DataTypes.UUID, allowNull: true, unique: true },
    subscription_id: { type: DataTypes.UUID, allowNull: true },
    status: { type: DataTypes.TEXT, allowNull: false },
    original_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    discount_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    final_amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    currency: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'VND' },
    reserved_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    reservation_expires_at: { type: DataTypes.DATE, allowNull: false },
    confirmed_at: { type: DataTypes.DATE, allowNull: true },
    released_at: { type: DataTypes.DATE, allowNull: true },
    release_reason: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    tableName: 'discount_redemptions',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
);

export const TrackDailyAnalytics = sequelize.define(
  'TrackDailyAnalytics',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    track_id: { type: DataTypes.UUID, allowNull: false },
    analytics_date: { type: DataTypes.DATEONLY, allowNull: false },
    total_plays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    qualified_plays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    unique_listeners: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    anonymous_sessions: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    total_listening_time: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    likes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    playlist_additions: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    completed_plays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    skipped_plays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'track_daily_analytics', timestamps: false },
);

// ---------------------------------------------------------------------------
// Real-time Messaging Models
// ---------------------------------------------------------------------------

export const Conversation = sequelize.define(
  'Conversation',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    participant_pair_key: { type: DataTypes.TEXT, allowNull: true, unique: true },
    last_message_id: { type: DataTypes.UUID, allowNull: true },
    last_message_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: 'conversations', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const ConversationParticipant = sequelize.define(
  'ConversationParticipant',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    conversation_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: false },
    last_read_at: { type: DataTypes.DATE, allowNull: true },
    last_read_message_id: { type: DataTypes.UUID, allowNull: true },
    marked_unread: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    is_muted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    is_pinned: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    is_archived: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    cleared_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'conversation_participants',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
);

export const Message = sequelize.define(
  'Message',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    conversation_id: { type: DataTypes.UUID, allowNull: false },
    sender_id: { type: DataTypes.UUID, allowNull: false },
    message_type: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'TEXT' },
    content: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    metadata_json: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    reply_to_message_id: { type: DataTypes.UUID, allowNull: true },
    edited_at: { type: DataTypes.DATE, allowNull: true },
    deleted_at: { type: DataTypes.DATE, allowNull: true },
    deleted_for_user_ids: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  { tableName: 'messages', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

// ---------------------------------------------------------------------------
// Music Reporting, Content Moderation & Artist Notifications Models
// ---------------------------------------------------------------------------

export const MusicReport = sequelize.define(
  'MusicReport',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    track_id: { type: DataTypes.UUID, allowNull: false },
    reporter_id: { type: DataTypes.UUID, allowNull: false },
    category: { type: DataTypes.TEXT, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    rights_claim_info: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'PENDING' },
    resolution_summary: { type: DataTypes.TEXT, allowNull: true },
    resolved_at: { type: DataTypes.DATE, allowNull: true },
    resolved_by: { type: DataTypes.UUID, allowNull: true },
    assigned_moderator_id: { type: DataTypes.UUID, allowNull: true },
    priority: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'normal' },
    escalated_to_admin: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    escalated_at: { type: DataTypes.DATE, allowNull: true },
    escalation_reason: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: 'music_reports', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const MusicReportAction = sequelize.define(
  'MusicReportAction',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    report_id: { type: DataTypes.UUID, allowNull: false },
    admin_id: { type: DataTypes.UUID, allowNull: true },
    action_type: { type: DataTypes.TEXT, allowNull: false },
    previous_status: { type: DataTypes.TEXT, allowNull: true },
    new_status: { type: DataTypes.TEXT, allowNull: true },
    internal_note: { type: DataTypes.TEXT, allowNull: true },
    artist_message: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'music_report_actions', timestamps: false },
);

export const TrackModeration = sequelize.define(
  'TrackModeration',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    track_id: { type: DataTypes.UUID, allowNull: false, unique: true },
    moderation_status: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'ACTIVE' },
    reason: { type: DataTypes.TEXT, allowNull: true },
    disabled_at: { type: DataTypes.DATE, allowNull: true },
    disabled_by: { type: DataTypes.UUID, allowNull: true },
    restored_at: { type: DataTypes.DATE, allowNull: true },
    restored_by: { type: DataTypes.UUID, allowNull: true },
  },
  { tableName: 'track_moderations', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' },
);

export const ArtistNotification = sequelize.define(
  'ArtistNotification',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    artist_id: { type: DataTypes.UUID, allowNull: false },
    user_id: { type: DataTypes.UUID, allowNull: true },
    track_id: { type: DataTypes.UUID, allowNull: true },
    report_id: { type: DataTypes.UUID, allowNull: true },
    notification_type: { type: DataTypes.TEXT, allowNull: false },
    title: { type: DataTypes.TEXT, allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false },
    is_read: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'artist_notifications', timestamps: false },
);

export const RolePermission = sequelize.define(
  'RolePermission',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    role: { type: DataTypes.TEXT, allowNull: false },
    permission_code: { type: DataTypes.TEXT, allowNull: false },
    granted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    updated_by: { type: DataTypes.UUID, allowNull: true },
  },
  {
    tableName: 'role_permissions',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
);

export const UserPermission = sequelize.define(
  'UserPermission',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    permission_code: { type: DataTypes.TEXT, allowNull: false },
    effect: { type: DataTypes.TEXT, allowNull: false },
    granted_by: { type: DataTypes.UUID, allowNull: true },
  },
  {
    tableName: 'user_permissions',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
);

export const UserViolation = sequelize.define(
  'UserViolation',
  {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    user_id: { type: DataTypes.UUID, allowNull: false },
    actor_id: { type: DataTypes.UUID, allowNull: true },
    actor_role: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'moderator' },
    action_type: { type: DataTypes.TEXT, allowNull: false },
    reason: { type: DataTypes.TEXT, allowNull: false },
    report_id: { type: DataTypes.UUID, allowNull: true },
    expires_at: { type: DataTypes.DATE, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  { tableName: 'user_violations', timestamps: false },
);

// ---------------------------------------------------------------------------
// Associations
// ---------------------------------------------------------------------------

User.hasOne(Profile, { foreignKey: 'user_id', as: 'profile' });
Profile.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.hasOne(Artist, { foreignKey: 'user_id', as: 'artist' });
Artist.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.hasMany(ArtistApplication, { foreignKey: 'user_id', as: 'artistApplications' });
ArtistApplication.belongsTo(User, { foreignKey: 'user_id', as: 'applicant' });
ArtistApplication.belongsTo(User, { foreignKey: 'reviewer_id', as: 'reviewer' });

Artist.hasMany(Album, { foreignKey: 'artist_id', as: 'albums' });
Album.belongsTo(Artist, { foreignKey: 'artist_id', as: 'artist' });

Artist.hasMany(Track, { foreignKey: 'artist_id', as: 'tracks' });
Track.belongsTo(Artist, { foreignKey: 'artist_id', as: 'artist' });

Album.hasMany(Track, { foreignKey: 'album_id', as: 'tracks' });
Track.belongsTo(Album, { foreignKey: 'album_id', as: 'album' });

User.hasMany(Playlist, { foreignKey: 'owner_id', as: 'playlists' });
Playlist.belongsTo(User, { foreignKey: 'owner_id', as: 'owner' });

Playlist.belongsToMany(Track, {
  through: PlaylistTrack,
  foreignKey: 'playlist_id',
  otherKey: 'track_id',
  as: 'tracks',
});
Track.belongsToMany(Playlist, {
  through: PlaylistTrack,
  foreignKey: 'track_id',
  otherKey: 'playlist_id',
  as: 'playlists',
});

User.hasOne(UserTwoFactor, { foreignKey: 'user_id', as: 'twoFactor' });
UserTwoFactor.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.hasMany(UserRecoveryCode, { foreignKey: 'user_id', as: 'recoveryCodes' });
UserRecoveryCode.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.hasMany(UserOAuthAccount, { foreignKey: 'user_id', as: 'oauthAccounts' });
UserOAuthAccount.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.hasMany(UserSession, { foreignKey: 'user_id', as: 'sessions' });
UserSession.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.hasMany(UserSubscription, { foreignKey: 'user_id', as: 'subscriptions' });
UserSubscription.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
SubscriptionPlan.hasMany(UserSubscription, { foreignKey: 'plan_id', as: 'subscriptions' });
UserSubscription.belongsTo(SubscriptionPlan, { foreignKey: 'plan_id', as: 'plan' });
UserSubscription.belongsTo(SubscriptionPlan, { foreignKey: 'pending_plan_id', as: 'pendingPlan' });
SubscriptionHistory.belongsTo(SubscriptionPlan, { foreignKey: 'plan_id', as: 'plan' });

UserSubscription.hasMany(Payment, { foreignKey: 'subscription_id', as: 'payments' });
Payment.belongsTo(UserSubscription, { foreignKey: 'subscription_id', as: 'subscription' });
Payment.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
Payment.belongsTo(SubscriptionPlan, { foreignKey: 'plan_id', as: 'plan' });

PlaylistTrack.belongsTo(Playlist, { foreignKey: 'playlist_id', as: 'playlist' });
PlaylistTrack.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });
UserLikesTrack.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });
UserLikesTrack.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
UserFollowArtist.belongsTo(Artist, { foreignKey: 'artist_id', as: 'artist' });
UserFollowArtist.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
AdminAuditLog.belongsTo(User, { foreignKey: 'actor_id', as: 'actor' });
ListeningEvent.belongsTo(Playlist, { foreignKey: 'playlist_id', as: 'playlist' });

Track.hasOne(TrackStat, { foreignKey: 'track_id', as: 'stats' });
TrackStat.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });

Track.hasMany(ListeningEvent, { foreignKey: 'track_id', as: 'listeningEvents' });
ListeningEvent.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });

User.hasMany(ListeningEvent, { foreignKey: 'user_id', as: 'listeningEvents' });
ListeningEvent.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

UserSubscription.hasMany(SubscriptionHistory, { foreignKey: 'subscription_id', as: 'history' });
SubscriptionHistory.belongsTo(UserSubscription, { foreignKey: 'subscription_id', as: 'subscription' });

Payment.hasMany(PaymentTransaction, { foreignKey: 'payment_id', as: 'transactions' });
PaymentTransaction.belongsTo(Payment, { foreignKey: 'payment_id', as: 'payment' });

Conversation.hasMany(ConversationParticipant, { foreignKey: 'conversation_id', as: 'participants' });
ConversationParticipant.belongsTo(Conversation, { foreignKey: 'conversation_id', as: 'conversation' });

User.hasMany(ConversationParticipant, { foreignKey: 'user_id', as: 'conversationMemberships' });
ConversationParticipant.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

Conversation.hasMany(Message, { foreignKey: 'conversation_id', as: 'messages' });
Message.belongsTo(Conversation, { foreignKey: 'conversation_id', as: 'conversation' });

User.hasMany(Message, { foreignKey: 'sender_id', as: 'sentMessages' });
Message.belongsTo(User, { foreignKey: 'sender_id', as: 'sender' });

Message.belongsTo(Message, { foreignKey: 'reply_to_message_id', as: 'replyTo' });

Discount.belongsTo(User, { foreignKey: 'created_by', as: 'creator' });
Discount.hasMany(DiscountRedemption, { foreignKey: 'discount_id', as: 'redemptions' });
DiscountRedemption.belongsTo(Discount, { foreignKey: 'discount_id', as: 'discount' });
DiscountRedemption.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
DiscountRedemption.belongsTo(Payment, { foreignKey: 'payment_id', as: 'payment' });
DiscountRedemption.belongsTo(UserSubscription, { foreignKey: 'subscription_id', as: 'subscription' });
Payment.belongsTo(Discount, { foreignKey: 'discount_id', as: 'discount' });
Payment.hasOne(DiscountRedemption, { foreignKey: 'payment_id', as: 'discountRedemption' });

Track.hasMany(TrackDailyAnalytics, { foreignKey: 'track_id', as: 'dailyAnalytics' });
TrackDailyAnalytics.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });

Track.hasMany(MusicReport, { foreignKey: 'track_id', as: 'reports' });
MusicReport.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });
MusicReport.belongsTo(User, { foreignKey: 'reporter_id', as: 'reporter' });
MusicReport.belongsTo(User, { foreignKey: 'resolved_by', as: 'resolver' });
MusicReport.belongsTo(User, { foreignKey: 'assigned_moderator_id', as: 'assignedModerator' });

User.hasMany(UserPermission, { foreignKey: 'user_id', as: 'permissionOverrides' });
UserPermission.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
UserPermission.belongsTo(User, { foreignKey: 'granted_by', as: 'granter' });

User.hasMany(UserViolation, { foreignKey: 'user_id', as: 'violations' });
UserViolation.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
UserViolation.belongsTo(User, { foreignKey: 'actor_id', as: 'actor' });

MusicReport.hasMany(MusicReportAction, { foreignKey: 'report_id', as: 'actions' });
MusicReportAction.belongsTo(MusicReport, { foreignKey: 'report_id', as: 'report' });
MusicReportAction.belongsTo(User, { foreignKey: 'admin_id', as: 'admin' });

Track.hasOne(TrackModeration, { foreignKey: 'track_id', as: 'moderation' });
TrackModeration.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });

Artist.hasMany(ArtistNotification, { foreignKey: 'artist_id', as: 'notifications' });
ArtistNotification.belongsTo(Artist, { foreignKey: 'artist_id', as: 'artist' });
ArtistNotification.belongsTo(Track, { foreignKey: 'track_id', as: 'track' });
ArtistNotification.belongsTo(MusicReport, { foreignKey: 'report_id', as: 'report' });

export const models = {
  User,
  Profile,
  Artist,
  ArtistApplication,
  Album,
  Track,
  Playlist,
  PlaylistTrack,
  UserLikesTrack,
  UserFollowArtist,
  RefreshToken,
  PasswordReset,
  SubscriptionPlan,
  SubscriptionFeature,
  UserSubscription,
  Payment,
  UserTwoFactor,
  UserRecoveryCode,
  UserOAuthAccount,
  UserSession,
  DatabaseBackup,
  ListeningEvent,
  TrackStat,
  TrackDailyAnalytics,
  AdminAuditLog,
  SubscriptionHistory,
  PaymentTransaction,
  PaymentWebhookEvent,
  Discount,
  DiscountRedemption,
  Conversation,
  ConversationParticipant,
  Message,
  MusicReport,
  MusicReportAction,
  TrackModeration,
  ArtistNotification,
  RolePermission,
  UserPermission,
  UserViolation,
};
