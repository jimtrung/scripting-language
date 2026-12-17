import { Injectable } from '@nestjs/common';
import { Op } from '../database/orm';
import {
  User,
  UserSubscription,
  SubscriptionHistory,
  Payment,
  DiscountRedemption,
} from '../database/models';

const SWEEP_INTERVAL_MS = 10 * 60 * 1000; // every 10 minutes

/**
 * Idempotent background maintenance jobs for:
 * - Subscription expiration & users.is_premium sync
 * - Pending payment expiration
 */
@Injectable()
export class PremiumJobsService {
  constructor() {
    this._timer = null;
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this._timer = setInterval(() => {
      this.runMaintenanceSweep().catch((err) => {
        console.warn('[PremiumJobs] Maintenance sweep skipped:', err.message);
      });
    }, SWEEP_INTERVAL_MS);
    if (typeof this._timer.unref === 'function') {
      this._timer.unref();
    }
  }

  onModuleDestroy() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async runMaintenanceSweep() {
    const now = new Date();

    // 1. Expire elapsed Active/Cancelled subscriptions & revoke is_premium
    const elapsedSubs = await UserSubscription.findAll({
      where: {
        status: { [Op.in]: ['Active', 'Cancelled'] },
        end_date: { [Op.lte]: now },
      },
      attributes: ['id', 'user_id', 'plan_id'],
    });

    for (const sub of elapsedSubs) {
      await UserSubscription.update(
        { status: 'Expired', auto_renew: false, updated_at: now },
        { where: { id: sub.id } },
      );
      await SubscriptionHistory.create({
        subscription_id: sub.id,
        user_id: sub.user_id,
        plan_id: sub.plan_id,
        event_type: 'expired',
        new_status: 'Expired',
      });
      await User.update(
        { is_premium: false, updated_at: now },
        { where: { id: sub.user_id } },
      );
    }

    // 2. Expire stale Pending payments
    const [expiredPaymentsCount] = await Payment.update(
      { status: 'Expired', updated_at: now },
      {
        where: {
          status: 'Pending',
          expires_at: { [Op.lte]: now },
        },
      },
    );

    // 3. Release expired discount reservations so coupon slots are freed promptly
    let releasedReservationsCount = 0;
    try {
      const [released] = await DiscountRedemption.update(
        {
          status: 'expired',
          released_at: now,
          release_reason: 'Checkout reservation expired',
          updated_at: now,
        },
        {
          where: {
            status: 'reserved',
            reservation_expires_at: { [Op.lte]: now },
          },
        },
      );
      releasedReservationsCount = Number(released || 0);
    } catch {
      releasedReservationsCount = 0;
    }

    return {
      expiredSubscriptions: elapsedSubs.length,
      expiredPayments: Number(expiredPaymentsCount || 0),
      releasedReservations: Number(releasedReservationsCount || 0),
    };
  }
}
