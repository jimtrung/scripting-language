import { Injectable, ForbiddenException } from '@nestjs/common';
import { query, isUuid } from '../database/pool';

export const FEATURES = {
  AD_FREE: 'AD_FREE',
  HIGH_AUDIO_QUALITY: 'HIGH_AUDIO_QUALITY',
  LOSSLESS_AUDIO: 'LOSSLESS_AUDIO',
  UNLIMITED_SKIPS: 'UNLIMITED_SKIPS',
  OFFLINE_DOWNLOAD: 'OFFLINE_DOWNLOAD',
  BACKGROUND_PLAYBACK: 'BACKGROUND_PLAYBACK',
  PREMIUM_CONTENT: 'PREMIUM_CONTENT',
  EXCLUSIVE_PLAYLISTS: 'EXCLUSIVE_PLAYLISTS',
};

const FREE_ENTITLEMENTS = {
  isPremium: false,
  source: 'free',
  planCode: 'free',
  planName: 'Free',
  planType: 'free',
  subscriptionId: null,
  status: 'Free',
  expiresAt: null,
  features: [],
  maxAudioQuality: 'standard',
  skipLimitPerHour: 6,
  adsEnabled: true,
};

@Injectable()
export class EntitlementService {
  /**
   * Resolve authoritative server-side Premium entitlements for a user.
   * Checks direct Active/Cancelled (within paid period) subscriptions first,
   * then valid Family memberships. Never trusts client claims.
   */
  async getUserEntitlements(userId) {
    if (!isUuid(userId)) {
      return { ...FREE_ENTITLEMENTS };
    }

    // 1. Check direct subscription (Active or Cancelled still within paid end_date)
    const directRes = await query(
      `SELECT us.id AS subscription_id, us.status, us.end_date,
              p.id AS plan_id, p.code AS plan_code, p.name AS plan_name,
              p.plan_type, p.features_json
       FROM user_subscriptions us
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       WHERE us.user_id = $1
         AND us.status IN ('Active', 'Cancelled')
         AND us.end_date > now()
         AND p.plan_type <> 'free'
       ORDER BY us.end_date DESC
       LIMIT 1`,
      [userId],
    );

    let grant = directRes.rows[0] || null;
    let source = 'direct';

    // 2. Fallback: check valid Family group membership where owner has active Family plan
    if (!grant) {
      const familyRes = await query(
        `SELECT us.id AS subscription_id, us.status, us.end_date,
                p.id AS plan_id, p.code AS plan_code, p.name AS plan_name,
                p.plan_type, p.features_json, fg.id AS family_id
         FROM family_members fm
         INNER JOIN family_groups fg ON fg.id = fm.family_id
         INNER JOIN user_subscriptions us ON us.user_id = fg.owner_id
         INNER JOIN subscription_plans p ON p.id = us.plan_id
         WHERE fm.user_id = $1
           AND us.status IN ('Active', 'Cancelled')
           AND us.end_date > now()
           AND p.plan_type = 'family'
         ORDER BY us.end_date DESC
         LIMIT 1`,
        [userId],
      );
      if (familyRes.rows[0]) {
        grant = familyRes.rows[0];
        source = 'family';
      }
    }

    if (!grant) {
      await this._syncUserPremiumFlag(userId, false);
      return { ...FREE_ENTITLEMENTS };
    }

    const featRes = await query(
      `SELECT feature_code FROM subscription_plan_features WHERE plan_id = $1`,
      [grant.plan_id],
    );
    const features =
      featRes.rows.length > 0
        ? featRes.rows.map((r) => r.feature_code)
        : Array.isArray(grant.features_json)
          ? grant.features_json
          : [];

    await this._syncUserPremiumFlag(userId, true);

    const hasLossless = features.includes(FEATURES.LOSSLESS_AUDIO);
    const hasHigh = features.includes(FEATURES.HIGH_AUDIO_QUALITY);

    return {
      isPremium: true,
      source,
      planCode: grant.plan_code,
      planName: grant.plan_name,
      planType: grant.plan_type,
      subscriptionId: grant.subscription_id,
      status: grant.status,
      expiresAt: grant.end_date,
      features,
      maxAudioQuality: hasLossless ? 'lossless' : hasHigh ? 'high' : 'standard',
      skipLimitPerHour: features.includes(FEATURES.UNLIMITED_SKIPS) ? null : 6,
      adsEnabled: !features.includes(FEATURES.AD_FREE),
    };
  }

  async hasFeature(userId, featureCode) {
    const entitlements = await this.getUserEntitlements(userId);
    return entitlements.isPremium && entitlements.features.includes(featureCode);
  }

  async assertFeature(userId, featureCode, message) {
    const allowed = await this.hasFeature(userId, featureCode);
    if (!allowed) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PREMIUM_REQUIRED',
        feature: featureCode,
        message:
          message ||
          `A Premium subscription with "${featureCode}" is required to access this feature.`,
      });
    }
  }

  async _syncUserPremiumFlag(userId, isPremium) {
    try {
      await query(
        'UPDATE users SET is_premium = $2, updated_at = now() WHERE id = $1 AND is_premium IS DISTINCT FROM $2',
        [userId, Boolean(isPremium)],
      );
    } catch (_) {}
  }
}
