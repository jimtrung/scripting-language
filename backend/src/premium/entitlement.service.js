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

export const ALL_PREMIUM_FEATURES = Object.values(FEATURES);

const FREE_ENTITLEMENTS = {
  isPremium: false,
  planCode: 'free',
  planName: 'Free',
  billingInterval: null,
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
   * Single Premium tier: Monthly and Yearly subscribers receive identical features.
   * Users without an active/cancelled-in-period Premium subscription receive Free access.
   */
  async getUserEntitlements(userId) {
    if (!isUuid(userId)) {
      return { ...FREE_ENTITLEMENTS };
    }

    const res = await query(
      `SELECT us.id AS subscription_id, us.status, us.billing_interval, us.end_date,
              p.id AS plan_id, p.code AS plan_code, p.name AS plan_name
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

    const activeSub = res.rows[0] || null;
    if (!activeSub) {
      await this._syncUserPremiumFlag(userId, false);
      return { ...FREE_ENTITLEMENTS };
    }

    await this._syncUserPremiumFlag(userId, true);

    return {
      isPremium: true,
      planCode: 'premium',
      planName: 'Premium',
      billingInterval:
        activeSub.billing_interval === 'annual'
          ? 'yearly'
          : activeSub.billing_interval || 'monthly',
      subscriptionId: activeSub.subscription_id,
      status: activeSub.status,
      expiresAt: activeSub.end_date,
      features: [...ALL_PREMIUM_FEATURES],
      maxAudioQuality: 'lossless',
      skipLimitPerHour: null,
      adsEnabled: false,
    };
  }

  /**
   * Check whether a user currently holds an active Premium subscription.
   */
  async hasActivePremiumSubscription(userId) {
    const ent = await this.getUserEntitlements(userId);
    return ent.isPremium;
  }

  /**
   * Check whether a user has a specific Premium feature entitlement.
   * All active Premium subscribers receive identical features regardless of billing interval.
   */
  async hasFeature(userId, featureCode) {
    const ent = await this.getUserEntitlements(userId);
    if (!ent.isPremium) return false;
    return ent.features.includes(featureCode);
  }

  async assertFeature(userId, featureCode, message = 'Premium subscription required') {
    const allowed = await this.hasFeature(userId, featureCode);
    if (!allowed) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PREMIUM_REQUIRED',
        requiredFeature: featureCode,
        message,
      });
    }
    return true;
  }

  async _syncUserPremiumFlag(userId, isPremium) {
    try {
      await query(
        `UPDATE users SET is_premium = $2, updated_at = now()
         WHERE id = $1 AND is_premium IS DISTINCT FROM $2`,
        [userId, Boolean(isPremium)],
      );
    } catch {
      // Non-fatal sync
    }
  }
}
