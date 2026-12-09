import { Injectable } from '@nestjs/common';
import { query } from '../database/pool';

const SWEEP_INTERVAL_MS = 10 * 60 * 1000; // every 10 minutes

/**
 * Idempotent background maintenance jobs for:
 * - Subscription expiration & users.is_premium sync
 * - Pending payment expiration
 * - Family invitation expiration
 * - Student verification expiration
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
    // 1. Expire elapsed Active/Cancelled subscriptions
    const expiredSubs = await query(
      `UPDATE user_subscriptions
       SET status = 'Expired', auto_renew = FALSE, updated_at = now()
       WHERE status IN ('Active', 'Cancelled') AND end_date <= now()
       RETURNING id, user_id, plan_id`,
    );

    for (const sub of expiredSubs.rows) {
      await query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, new_status)
         VALUES ($1, $2, $3, 'expired', 'Expired')`,
        [sub.id, sub.user_id, sub.plan_id],
      );
      await query(
        'UPDATE users SET is_premium = FALSE, updated_at = now() WHERE id = $1',
        [sub.user_id],
      );
    }

    // 2. Expire stale Pending payments
    const expiredPayments = await query(
      `UPDATE payments
       SET status = 'Expired', updated_at = now()
       WHERE status = 'Pending' AND expires_at <= now()
       RETURNING id`,
    );

    // 3. Expire stale Family invitations
    const expiredInvites = await query(
      `UPDATE family_invitations
       SET status = 'Expired'
       WHERE status = 'Pending' AND expires_at <= now()
       RETURNING id`,
    );

    // 4. Expire Student verifications past revalidation date
    const expiredStudents = await query(
      `UPDATE student_verifications
       SET status = 'Expired', updated_at = now()
       WHERE status = 'Verified' AND expires_at <= now()
       RETURNING id`,
    );

    return {
      expiredSubscriptions: expiredSubs.rowCount || 0,
      expiredPayments: expiredPayments.rowCount || 0,
      expiredInvitations: expiredInvites.rowCount || 0,
      expiredStudentVerifications: expiredStudents.rowCount || 0,
    };
  }
}
