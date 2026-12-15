import { Injectable, ForbiddenException } from '@nestjs/common';
import { Op, isUuid } from '../database/orm';
import { User, UserSubscription, SubscriptionPlan } from '../database/models';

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
  async getUserEntitlements(userId) {
    if (!isUuid(userId)) {
      return { ...FREE_ENTITLEMENTS };
    }

    const activeSub = await UserSubscription.findOne({
      where: {
        user_id: userId,
        status: { [Op.in]: ['Active', 'Cancelled'] },
        end_date: { [Op.gt]: new Date() },
      },
      include: [
        {
          model: SubscriptionPlan,
          as: 'plan',
          required: true,
          where: { plan_type: { [Op.ne]: 'free' } },
          attributes: ['id', 'code', 'name', 'plan_type'],
        },
      ],
      order: [['end_date', 'DESC']],
    });

    if (!activeSub) {
      await this._syncUserPremiumFlag(userId, false);
      return { ...FREE_ENTITLEMENTS };
    }

    const sub = typeof activeSub.get === 'function' ? activeSub.get({ plain: true }) : activeSub;
    await this._syncUserPremiumFlag(userId, true);

    return {
      isPremium: true,
      planCode: 'premium',
      planName: 'Premium',
      billingInterval:
        sub.billing_interval === 'annual'
          ? 'yearly'
          : sub.billing_interval || 'monthly',
      subscriptionId: sub.id || sub.subscription_id,
      status: sub.status,
      expiresAt: sub.end_date,
      features: [...ALL_PREMIUM_FEATURES],
      maxAudioQuality: 'lossless',
      skipLimitPerHour: null,
      adsEnabled: false,
    };
  }

  async hasActivePremiumSubscription(userId) {
    const ent = await this.getUserEntitlements(userId);
    return ent.isPremium;
  }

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
      await User.update(
        { is_premium: Boolean(isPremium), updated_at: new Date() },
        { where: { id: userId, is_premium: { [Op.ne]: Boolean(isPremium) } } },
      );
    } catch {
      // Non-fatal sync
    }
  }
}
