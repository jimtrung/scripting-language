import {
  Injectable,
  Dependencies,
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { query, withTransaction, isUuid } from '../database/pool';
import { EntitlementService } from './entitlement.service';
import { PaymentService } from './payment.service';
import { sendEmail } from '../auth/mailer';
import { logSecurityEvent } from '../security/security-logger';

@Injectable()
@Dependencies(EntitlementService, PaymentService)
export class SubscriptionService {
  constructor(entitlementService, paymentService) {
    this.entitlementService = entitlementService;
    this.paymentService = paymentService;
  }

  async getPlans(includeInactive = false) {
    const whereSql = includeInactive ? '' : 'WHERE p.is_active = TRUE';
    const plansRes = await query(
      `SELECT p.*,
              COALESCE(
                json_agg(
                  json_build_object('code', f.code, 'name', f.name, 'description', f.description)
                ) FILTER (WHERE f.code IS NOT NULL),
                '[]'::json
              ) AS features
       FROM subscription_plans p
       LEFT JOIN subscription_plan_features pf ON pf.plan_id = p.id
       LEFT JOIN subscription_features f ON f.code = pf.feature_code
       ${whereSql}
       GROUP BY p.id
       ORDER BY p.display_order ASC, p.monthly_price ASC`,
    );

    return plansRes.rows.map((p) => {
      const monthly = Number(p.monthly_price);
      const annual = Number(p.annual_price);
      const annualSavings = monthly > 0 ? Math.max(0, monthly * 12 - annual) : 0;
      return {
        ...p,
        monthly_price: monthly,
        annual_price: annual,
        discount_percent: Number(p.discount_percent || 0),
        annual_savings: annualSavings,
      };
    });
  }

  async getMySubscription(userId) {
    const entitlements = await this.entitlementService.getUserEntitlements(userId);
    const subRes = await query(
      `SELECT us.*, p.code AS plan_code, p.name AS plan_name, p.plan_type,
              p.monthly_price, p.annual_price, p.max_family_members
       FROM user_subscriptions us
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       WHERE us.user_id = $1
       ORDER BY
         CASE WHEN us.status = 'Active' THEN 0
              WHEN us.status = 'Cancelled' AND us.end_date > now() THEN 1
              WHEN us.status = 'Pending' THEN 2
              ELSE 3 END,
         us.created_at DESC
       LIMIT 1`,
      [userId],
    );

    const lastPaymentRes = await query(
      `SELECT id, provider, status, amount, currency, reference_code, paid_at, created_at
       FROM payments
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId],
    );

    return {
      subscription: subRes.rows[0] || null,
      entitlements,
      last_payment: lastPaymentRes.rows[0] || null,
    };
  }

  async getHistory(userId) {
    const res = await query(
      `SELECT sh.*, p.name AS plan_name, p.code AS plan_code
       FROM subscription_history sh
       LEFT JOIN subscription_plans p ON p.id = sh.plan_id
       WHERE sh.user_id = $1
       ORDER BY sh.created_at DESC
       LIMIT 100`,
      [userId],
    );
    return res.rows;
  }

  /**
   * Start a checkout flow for a Premium plan.
   * Creates a Pending subscription + Payment (MoMo or VietQR).
   * Never activates Premium until verified server-side payment callback/reconciliation.
   */
  async checkout(
    userId,
    {
      planCode,
      planId,
      billingInterval = 'monthly',
      provider = 'bank_transfer',
      idempotencyKey = null,
    } = {},
  ) {
    if (!['monthly', 'annual'].includes(billingInterval)) {
      throw new BadRequestException('billingInterval must be "monthly" or "annual"');
    }

    const plan = await this._resolvePlan({ planCode, planId });
    if (!plan.is_active) {
      throw new BadRequestException('Selected subscription plan is not active');
    }
    if (plan.plan_type === 'free') {
      throw new BadRequestException('Free plan does not require checkout');
    }

    // Enforce verified Student status for Premium Student plan
    if (plan.requires_student_verification) {
      const sv = await query(
        `SELECT id FROM student_verifications
         WHERE user_id = $1 AND status = 'Verified'
           AND (expires_at IS NULL OR expires_at > now())
         LIMIT 1`,
        [userId],
      );
      if (!sv.rows[0]) {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'STUDENT_VERIFICATION_REQUIRED',
          message:
            'You must complete Student Verification before subscribing to Premium Student.',
        });
      }
    }

    // Prevent duplicate active subscription on the exact same plan & interval
    const activeRes = await query(
      `SELECT us.id, us.plan_id, us.billing_interval, p.code AS plan_code
       FROM user_subscriptions us
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       WHERE us.user_id = $1 AND us.status = 'Active' AND us.end_date > now()
       LIMIT 1`,
      [userId],
    );
    if (
      activeRes.rows[0] &&
      activeRes.rows[0].plan_id === plan.id &&
      activeRes.rows[0].billing_interval === billingInterval
    ) {
      throw new ConflictException(
        'You already have an active subscription on this plan.',
      );
    }

    const amount =
      billingInterval === 'annual'
        ? Number(plan.annual_price)
        : Number(plan.monthly_price);

    // Idempotent subscription creation
    let subscription;
    if (idempotencyKey) {
      const existingSub = await query(
        'SELECT * FROM user_subscriptions WHERE idempotency_key = $1 AND user_id = $2',
        [idempotencyKey, userId],
      );
      subscription = existingSub.rows[0] || null;
    }

    if (!subscription) {
      subscription = await withTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO user_subscriptions (
             user_id, plan_id, status, billing_interval, amount, currency, idempotency_key
           )
           VALUES ($1, $2, 'Pending', $3, $4, $5, $6)
           RETURNING *`,
          [
            userId,
            plan.id,
            billingInterval,
            amount,
            plan.currency,
            idempotencyKey || null,
          ],
        );
        const created = inserted.rows[0];

        await client.query(
          `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata)
           VALUES ($1, $2, $3, 'created', NULL, 'Pending', $4)`,
          [
            created.id,
            userId,
            plan.id,
            JSON.stringify({ billingInterval, amount, provider }),
          ],
        );
        return created;
      });
    }

    const payment = await this.paymentService.createPayment({
      userId,
      subscriptionId: subscription.id,
      planId: plan.id,
      billingInterval,
      provider,
      amount,
      currency: plan.currency,
      description: `${plan.name} (${billingInterval})`,
      idempotencyKey: idempotencyKey ? `pay:${idempotencyKey}` : null,
    });

    return { subscription, payment, plan };
  }

  async upgrade(userId, payload) {
    return this.checkout(userId, payload);
  }

  async downgrade(userId, { planCode, planId } = {}) {
    const targetPlan = await this._resolvePlan({ planCode, planId });
    const activeRes = await query(
      `SELECT * FROM user_subscriptions
       WHERE user_id = $1 AND status = 'Active' AND end_date > now()
       LIMIT 1`,
      [userId],
    );
    const active = activeRes.rows[0];
    if (!active) {
      throw new NotFoundException('No active subscription found to downgrade');
    }

    if (targetPlan.plan_type === 'free') {
      return this.cancel(userId, { reason: 'Downgraded to Free at period end' });
    }

    const updated = await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE user_subscriptions
         SET pending_plan_id = $2, updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [active.id, targetPlan.id],
      );
      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata)
         VALUES ($1, $2, $3, 'downgraded', 'Active', 'Active', $4)`,
        [
          active.id,
          userId,
          targetPlan.id,
          JSON.stringify({ effectiveAt: active.end_date, targetPlan: targetPlan.code }),
        ],
      );
      return res.rows[0];
    });

    return {
      subscription: updated,
      effective_date: active.end_date,
      message: `Your plan will switch to ${targetPlan.name} at the end of your current billing period.`,
    };
  }

  async cancel(userId, { reason = '' } = {}) {
    const activeRes = await query(
      `SELECT * FROM user_subscriptions
       WHERE user_id = $1 AND status = 'Active' AND end_date > now()
       LIMIT 1`,
      [userId],
    );
    const active = activeRes.rows[0];
    if (!active) {
      throw new NotFoundException('No active subscription found to cancel');
    }

    const updated = await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Cancelled', auto_renew = FALSE, cancelled_at = now(), updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [active.id],
      );
      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata)
         VALUES ($1, $2, $3, 'cancelled', 'Active', 'Cancelled', $4)`,
        [active.id, userId, active.plan_id, JSON.stringify({ reason, accessUntil: active.end_date })],
      );
      return res.rows[0];
    });

    // Notify user asynchronously
    query('SELECT email FROM users WHERE id = $1', [userId])
      .then((u) => {
        if (u.rows[0]?.email) {
          sendEmail({
            to: u.rows[0].email,
            subject: 'Resonance Subscription Cancelled',
            html: `<p>Your subscription has been cancelled. You will keep Premium access until <strong>${new Date(active.end_date).toUTCString()}</strong>.</p>`,
          }).catch(() => {});
        }
      })
      .catch(() => {});

    return {
      subscription: updated,
      access_until: active.end_date,
      message: 'Subscription cancelled. Premium access remains active until the end of the paid period.',
    };
  }

  async reactivate(userId) {
    const res = await query(
      `SELECT * FROM user_subscriptions
       WHERE user_id = $1 AND status = 'Cancelled' AND end_date > now()
       ORDER BY end_date DESC LIMIT 1`,
      [userId],
    );
    const sub = res.rows[0];
    if (!sub) {
      throw new NotFoundException(
        'No cancelled subscription within its paid period found to reactivate',
      );
    }

    const updated = await withTransaction(async (client) => {
      const upd = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Active', auto_renew = TRUE, cancelled_at = NULL, updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [sub.id],
      );
      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status)
         VALUES ($1, $2, $3, 'reactivated', 'Cancelled', 'Active')`,
        [sub.id, userId, sub.plan_id],
      );
      return upd.rows[0];
    });

    return { subscription: updated, message: 'Subscription reactivated.' };
  }

  async renew(userId, { provider = 'bank_transfer', billingInterval } = {}) {
    const latestRes = await query(
      `SELECT us.*, p.code AS plan_code
       FROM user_subscriptions us
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       WHERE us.user_id = $1 AND p.plan_type <> 'free'
       ORDER BY us.created_at DESC
       LIMIT 1`,
      [userId],
    );
    const latest = latestRes.rows[0];
    if (!latest) {
      throw new NotFoundException('No previous Premium subscription found to renew');
    }

    return this.checkout(userId, {
      planId: latest.plan_id,
      billingInterval: billingInterval || latest.billing_interval,
      provider,
    });
  }

  // -------------------- Admin Plan & Subscription Management --------------------

  async createPlan(data, adminActor) {
    const {
      code,
      name,
      description = '',
      plan_type = 'individual',
      monthly_price = 0,
      annual_price = 0,
      currency = 'VND',
      discount_percent = 0,
      discount_label = null,
      max_family_members = 1,
      requires_student_verification = false,
      is_active = true,
      display_order = 10,
      features = [],
    } = data || {};

    if (!code || !name) {
      throw new BadRequestException('code and name are required');
    }

    const created = await withTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO subscription_plans (
           code, name, description, plan_type, monthly_price, annual_price,
           currency, discount_percent, discount_label, max_family_members,
           requires_student_verification, is_active, display_order, features_json
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING *`,
        [
          code,
          name,
          description,
          plan_type,
          monthly_price,
          annual_price,
          currency,
          discount_percent,
          discount_label,
          max_family_members,
          Boolean(requires_student_verification),
          Boolean(is_active),
          display_order,
          JSON.stringify(features),
        ],
      );
      const plan = res.rows[0];
      for (const fCode of features) {
        await client.query(
          `INSERT INTO subscription_plan_features (plan_id, feature_code)
           VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [plan.id, fCode],
        );
      }
      return plan;
    });

    logSecurityEvent('admin_plan_created', {
      actorId: adminActor.userId,
      planId: created.id,
      code: created.code,
    });
    return created;
  }

  async updatePlan(planId, data, adminActor) {
    if (!isUuid(planId)) throw new NotFoundException('Plan not found');
    const updated = await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE subscription_plans
         SET name = COALESCE($2, name),
             description = COALESCE($3, description),
             monthly_price = COALESCE($4, monthly_price),
             annual_price = COALESCE($5, annual_price),
             discount_percent = COALESCE($6, discount_percent),
             discount_label = COALESCE($7, discount_label),
             max_family_members = COALESCE($8, max_family_members),
             is_active = COALESCE($9, is_active),
             display_order = COALESCE($10, display_order),
             features_json = COALESCE($11, features_json),
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [
          planId,
          data.name ?? null,
          data.description ?? null,
          data.monthly_price ?? null,
          data.annual_price ?? null,
          data.discount_percent ?? null,
          data.discount_label ?? null,
          data.max_family_members ?? null,
          data.is_active !== undefined ? Boolean(data.is_active) : null,
          data.display_order ?? null,
          Array.isArray(data.features) ? JSON.stringify(data.features) : null,
        ],
      );
      if (!res.rows[0]) throw new NotFoundException('Plan not found');

      if (Array.isArray(data.features)) {
        await client.query(
          'DELETE FROM subscription_plan_features WHERE plan_id = $1',
          [planId],
        );
        for (const fCode of data.features) {
          await client.query(
            `INSERT INTO subscription_plan_features (plan_id, feature_code)
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [planId, fCode],
          );
        }
      }
      return res.rows[0];
    });

    logSecurityEvent('admin_plan_updated', {
      actorId: adminActor.userId,
      planId,
    });
    return updated;
  }

  async listAllSubscriptions({ search = '', status = '' } = {}) {
    const where = [];
    const params = [];
    if (status) {
      params.push(status);
      where.push(`us.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      where.push(`(u.username ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const res = await query(
      `SELECT us.*, u.username, u.email, p.name AS plan_name, p.code AS plan_code
       FROM user_subscriptions us
       INNER JOIN users u ON u.id = us.user_id
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       ${whereSql}
       ORDER BY us.created_at DESC
       LIMIT 100`,
      params,
    );
    return res.rows;
  }

  async suspendSubscription(subscriptionId, adminActor, reason = 'Suspended by administrator') {
    if (!isUuid(subscriptionId)) throw new NotFoundException('Subscription not found');
    const updated = await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Suspended', suspended_at = now(), suspension_reason = $2, auto_renew = FALSE, updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [subscriptionId, reason],
      );
      const sub = res.rows[0];
      if (!sub) throw new NotFoundException('Subscription not found');
      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, new_status, metadata)
         VALUES ($1, $2, $3, 'suspended', 'Suspended', $4)`,
        [sub.id, sub.user_id, sub.plan_id, JSON.stringify({ actorId: adminActor.userId, reason })],
      );
      await client.query('UPDATE users SET is_premium = FALSE, updated_at = now() WHERE id = $1', [
        sub.user_id,
      ]);
      return sub;
    });
    logSecurityEvent('admin_subscription_suspended', {
      actorId: adminActor.userId,
      subscriptionId,
    });
    return updated;
  }

  async reactivateSubscriptionAdmin(subscriptionId, adminActor) {
    if (!isUuid(subscriptionId)) throw new NotFoundException('Subscription not found');
    const updated = await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Active', suspended_at = NULL, suspension_reason = NULL, updated_at = now()
         WHERE id = $1 AND end_date > now()
         RETURNING *`,
        [subscriptionId],
      );
      const sub = res.rows[0];
      if (!sub) {
        throw new BadRequestException('Subscription not found or already expired');
      }
      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, new_status, metadata)
         VALUES ($1, $2, $3, 'reactivated', 'Active', $4)`,
        [sub.id, sub.user_id, sub.plan_id, JSON.stringify({ actorId: adminActor.userId })],
      );
      await client.query('UPDATE users SET is_premium = TRUE, updated_at = now() WHERE id = $1', [
        sub.user_id,
      ]);
      return sub;
    });
    logSecurityEvent('admin_subscription_reactivated', {
      actorId: adminActor.userId,
      subscriptionId,
    });
    return updated;
  }

  async _resolvePlan({ planCode, planId }) {
    let res;
    if (planId && isUuid(planId)) {
      res = await query('SELECT * FROM subscription_plans WHERE id = $1', [planId]);
    } else if (planCode) {
      res = await query('SELECT * FROM subscription_plans WHERE code = $1', [
        String(planCode).trim().toLowerCase(),
      ]);
    } else {
      throw new BadRequestException('planCode or planId is required');
    }
    if (!res.rows[0]) {
      throw new NotFoundException('Subscription plan not found');
    }
    return res.rows[0];
  }
}
