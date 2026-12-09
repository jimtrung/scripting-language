import {
  Injectable,
  Dependencies,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { query, withTransaction, isUuid } from '../database/pool';
import { EntitlementService, ALL_PREMIUM_FEATURES } from './entitlement.service';
import { PaymentService } from './payment.service';
import { logSecurityEvent } from '../security/security-logger';

export function normalizeInterval(raw) {
  const val = String(raw || 'monthly').trim().toLowerCase();
  if (val === 'yearly' || val === 'annual') return 'yearly';
  if (val === 'monthly') return 'monthly';
  throw new BadRequestException('billingInterval must be "monthly" or "yearly"');
}

function planCodeForInterval(interval) {
  return interval === 'yearly' ? 'premium_yearly' : 'premium_monthly';
}

@Injectable()
@Dependencies(EntitlementService, PaymentService)
export class SubscriptionService {
  constructor(entitlementService, paymentService) {
    this.entitlementService = entitlementService;
    this.paymentService = paymentService;
  }

  /**
   * Return the two Premium billing configurations (Monthly & Yearly) from DB.
   * Both share identical Premium features.
   */
  async getPlans(includeInactive = false) {
    const whereSql = includeInactive
      ? `WHERE p.code IN ('premium_monthly', 'premium_yearly')`
      : `WHERE p.code IN ('premium_monthly', 'premium_yearly') AND p.is_active = TRUE`;

    const res = await query(
      `SELECT p.id, p.code, p.name, p.description, p.plan_type,
              COALESCE(NULLIF(p.price, 0), CASE WHEN p.billing_interval IN ('yearly','annual') THEN p.annual_price ELSE p.monthly_price END) AS price,
              p.currency, p.billing_interval,
              COALESCE(p.duration_months, CASE WHEN p.billing_interval IN ('yearly','annual') THEN 12 ELSE 1 END) AS duration_months,
              p.is_active, p.display_order, p.created_at, p.updated_at
       FROM subscription_plans p
       ${whereSql}
       ORDER BY p.display_order ASC, p.created_at ASC`,
    );

    const featRes = await query(
      `SELECT code, name, description FROM subscription_features ORDER BY code ASC`,
    );
    const features =
      featRes.rows.length > 0
        ? featRes.rows
        : ALL_PREMIUM_FEATURES.map((code) => ({
            code,
            name: code.replace(/_/g, ' '),
            description: '',
          }));

    return res.rows.map((p) => ({
      ...p,
      billing_interval: p.billing_interval === 'annual' ? 'yearly' : p.billing_interval,
      price: Number(p.price),
      duration_months: Number(p.duration_months),
      features,
    }));
  }

  async _getActivePlanByInterval(interval) {
    const code = planCodeForInterval(interval);
    const res = await query(
      `SELECT p.id, p.code, p.name, p.description, p.plan_type,
              COALESCE(NULLIF(p.price, 0), CASE WHEN p.billing_interval IN ('yearly','annual') THEN p.annual_price ELSE p.monthly_price END) AS price,
              p.currency, p.billing_interval,
              COALESCE(p.duration_months, CASE WHEN p.billing_interval IN ('yearly','annual') THEN 12 ELSE 1 END) AS duration_months,
              p.is_active
       FROM subscription_plans p
       WHERE p.code = $1 AND p.is_active = TRUE`,
      [code],
    );
    const plan = res.rows[0];
    if (!plan) {
      throw new NotFoundException(`Premium ${interval} billing option is currently unavailable`);
    }
    return {
      ...plan,
      billing_interval: interval,
      price: Number(plan.price),
      duration_months: Number(plan.duration_months),
    };
  }

  async getMySubscription(userId) {
    const entitlements = await this.entitlementService.getUserEntitlements(userId);
    const subRes = await query(
      `SELECT us.*,
              p.code AS plan_code, p.name AS plan_name,
              pp.code AS pending_plan_code, pp.billing_interval AS pending_billing_interval
       FROM user_subscriptions us
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       LEFT JOIN subscription_plans pp ON pp.id = us.pending_plan_id
       WHERE us.user_id = $1
       ORDER BY
         CASE us.status
           WHEN 'Active' THEN 1
           WHEN 'Cancelled' THEN 2
           WHEN 'PastDue' THEN 3
           WHEN 'Pending' THEN 4
           ELSE 5
         END,
         us.created_at DESC
       LIMIT 1`,
      [userId],
    );

    const row = subRes.rows[0] || null;
    const subscription = row
      ? {
          ...row,
          plan_name: 'Premium',
          billing_interval: row.billing_interval === 'annual' ? 'yearly' : row.billing_interval,
          amount_paid: Number(row.amount || 0),
        }
      : null;

    return { subscription, entitlements };
  }

  async getHistory(userId) {
    const res = await query(
      `SELECT sh.*, p.code AS plan_code, p.name AS plan_name
       FROM subscription_history sh
       LEFT JOIN subscription_plans p ON p.id = sh.plan_id
       WHERE sh.user_id = $1
       ORDER BY sh.created_at DESC
       LIMIT 50`,
      [userId],
    );
    return res.rows.map((r) => ({
      ...r,
      action: r.event_type,
      new_plan_name: r.plan_name || 'Premium',
    }));
  }

  /**
   * Start Premium checkout for Monthly or Yearly billing.
   * Never activates Premium here; activation happens only on verified payment callback.
   */
  async checkout(
    userId,
    { billingInterval = 'monthly', provider = 'vnpay', idempotencyKey = null } = {},
  ) {
    const interval = normalizeInterval(billingInterval);
    const plan = await this._getActivePlanByInterval(interval);

    // Prevent duplicate active subscriptions
    const activeRes = await query(
      `SELECT id FROM user_subscriptions
       WHERE user_id = $1 AND status = 'Active' AND end_date > now()
       LIMIT 1`,
      [userId],
    );
    if (activeRes.rows[0]) {
      throw new ConflictException(
        'You already have an active Premium subscription. Use renew or change billing interval instead.',
      );
    }

    const subRes = await query(
      `INSERT INTO user_subscriptions (user_id, plan_id, status, billing_interval, amount, currency, auto_renew)
       VALUES ($1, $2, 'Pending', $3, $4, $5, FALSE)
       RETURNING *`,
      [userId, plan.id, interval, plan.price, plan.currency],
    );
    const pendingSub = subRes.rows[0];

    const payment = await this.paymentService.createPayment({
      userId,
      subscriptionId: pendingSub.id,
      planId: plan.id,
      billingInterval: interval,
      provider,
      amount: plan.price,
      currency: plan.currency,
      idempotencyKey,
      description: `Resonance Premium (${interval === 'yearly' ? 'Yearly' : 'Monthly'})`,
    });

    return {
      subscription: pendingSub,
      payment,
      plan,
      billingInterval: interval,
      checkoutUrl: payment.checkout_url,
      qrCodeUrl: payment.qr_code_url,
      bankInfo: payment.bank_info,
    };
  }

  /**
   * Switch between Monthly and Yearly billing intervals:
   * - Monthly -> Yearly: creates upgrade checkout payment linked to the active subscription.
   * - Yearly -> Monthly: schedules downgrade at end of current paid period without extra charge.
   */
  async switchBillingInterval(
    userId,
    { billingInterval, provider = 'vnpay', idempotencyKey = null } = {},
  ) {
    const targetInterval = normalizeInterval(billingInterval);
    const targetPlan = await this._getActivePlanByInterval(targetInterval);

    const activeRes = await query(
      `SELECT * FROM user_subscriptions
       WHERE user_id = $1 AND status = 'Active' AND end_date > now()
       ORDER BY end_date DESC LIMIT 1`,
      [userId],
    );
    const active = activeRes.rows[0];
    if (!active) {
      throw new BadRequestException('No active Premium subscription to switch');
    }

    const currentInterval =
      active.billing_interval === 'annual' ? 'yearly' : active.billing_interval;
    if (currentInterval === targetInterval) {
      throw new BadRequestException(
        `Your subscription is already billed ${targetInterval}`,
      );
    }

    // Yearly -> Monthly: apply at end of current paid period
    if (currentInterval === 'yearly' && targetInterval === 'monthly') {
      const updated = await query(
        `UPDATE user_subscriptions
         SET pending_plan_id = $2, updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [active.id, targetPlan.id],
      );

      await query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata)
         VALUES ($1, $2, $3, 'billing_switch_scheduled', 'Active', 'Active', $4)`,
        [
          active.id,
          userId,
          targetPlan.id,
          JSON.stringify({
            fromInterval: 'yearly',
            toInterval: 'monthly',
            effectiveDate: active.end_date,
          }),
        ],
      );

      return {
        scheduled: true,
        subscription: updated.rows[0],
        effectiveDate: active.end_date,
        message:
          'Billing switch to Monthly scheduled for the end of your current yearly billing period.',
      };
    }

    // Monthly -> Yearly: create checkout payment to extend/upgrade on verified payment
    const payment = await this.paymentService.createPayment({
      userId,
      subscriptionId: active.id,
      planId: targetPlan.id,
      billingInterval: 'yearly',
      provider,
      amount: targetPlan.price,
      currency: targetPlan.currency,
      idempotencyKey,
      description: 'Resonance Premium — Switch to Yearly Billing',
    });

    return {
      scheduled: false,
      subscription: active,
      payment,
      plan: targetPlan,
      billingInterval: 'yearly',
      checkoutUrl: payment.checkout_url,
      qrCodeUrl: payment.qr_code_url,
      bankInfo: payment.bank_info,
    };
  }

  /**
   * Cancel active subscription while preserving Premium access until end_date.
   */
  async cancel(userId, reason = '') {
    return withTransaction(async (client) => {
      const res = await client.query(
        `SELECT * FROM user_subscriptions
         WHERE user_id = $1 AND status = 'Active' AND end_date > now()
         FOR UPDATE`,
        [userId],
      );
      const sub = res.rows[0];
      if (!sub) {
        throw new BadRequestException('No active Premium subscription to cancel');
      }

      const updated = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Cancelled', auto_renew = FALSE, cancelled_at = now(), updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [sub.id],
      );

      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata)
         VALUES ($1, $2, $3, 'cancelled', 'Active', 'Cancelled', $4)`,
        [sub.id, userId, sub.plan_id, JSON.stringify({ reason })],
      );

      return {
        subscription: updated.rows[0],
        message: 'Subscription cancelled. Premium access remains active until the end of your paid period.',
      };
    });
  }

  /**
   * Reactivate a Cancelled subscription before its end_date.
   */
  async reactivate(userId) {
    return withTransaction(async (client) => {
      const res = await client.query(
        `SELECT * FROM user_subscriptions
         WHERE user_id = $1 AND status = 'Cancelled' AND end_date > now()
         ORDER BY end_date DESC LIMIT 1
         FOR UPDATE`,
        [userId],
      );
      const sub = res.rows[0];
      if (!sub) {
        throw new BadRequestException('No cancelled subscription eligible for reactivation');
      }

      const updated = await client.query(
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

      return { subscription: updated.rows[0] };
    });
  }

  /**
   * Renew an existing subscription (extends end_date on verified payment).
   */
  async renew(
    userId,
    { billingInterval = null, provider = 'vnpay', idempotencyKey = null } = {},
  ) {
    const subRes = await query(
      `SELECT * FROM user_subscriptions
       WHERE user_id = $1 AND status IN ('Active', 'Cancelled', 'Expired')
       ORDER BY end_date DESC NULLS LAST, created_at DESC
       LIMIT 1`,
      [userId],
    );
    const sub = subRes.rows[0];
    if (!sub) {
      return this.checkout(userId, {
        billingInterval: billingInterval || 'monthly',
        provider,
        idempotencyKey,
      });
    }

    const interval = normalizeInterval(billingInterval || sub.billing_interval || 'monthly');
    const plan = await this._getActivePlanByInterval(interval);

    const payment = await this.paymentService.createPayment({
      userId,
      subscriptionId: sub.id,
      planId: plan.id,
      billingInterval: interval,
      provider,
      amount: plan.price,
      currency: plan.currency,
      idempotencyKey,
      description: `Resonance Premium Renewal (${interval === 'yearly' ? 'Yearly' : 'Monthly'})`,
    });

    return {
      subscription: sub,
      payment,
      plan,
      billingInterval: interval,
      checkoutUrl: payment.checkout_url,
      qrCodeUrl: payment.qr_code_url,
      bankInfo: payment.bank_info,
    };
  }

  // ==================== ADMIN MANAGEMENT ====================

  async updatePlan(planId, data, actor) {
    if (!isUuid(planId)) throw new NotFoundException('Plan not found');

    const numericPrice =
      data.price !== undefined ? Number(data.price) : undefined;
    if (numericPrice !== undefined && (!Number.isFinite(numericPrice) || numericPrice <= 0)) {
      throw new BadRequestException('Price must be a positive VND amount');
    }

    const res = await query(
      `UPDATE subscription_plans
       SET name = COALESCE($2, name),
           description = COALESCE($3, description),
           price = COALESCE($4, price),
           monthly_price = CASE WHEN billing_interval = 'monthly' AND $4 IS NOT NULL THEN $4 ELSE monthly_price END,
           annual_price = CASE WHEN billing_interval IN ('yearly','annual') AND $4 IS NOT NULL THEN $4 ELSE annual_price END,
           is_active = COALESCE($5, is_active),
           updated_at = now()
       WHERE id = $1 AND code IN ('premium_monthly', 'premium_yearly')
       RETURNING *`,
      [
        planId,
        data.name ?? null,
        data.description ?? null,
        numericPrice ?? null,
        data.is_active !== undefined ? Boolean(data.is_active) : null,
      ],
    );
    if (!res.rows[0]) throw new NotFoundException('Premium billing plan not found');

    logSecurityEvent('admin_plan_updated', {
      actorId: actor.userId,
      planId,
      code: res.rows[0].code,
      price: Number(res.rows[0].price),
      isActive: res.rows[0].is_active,
    });
    return res.rows[0];
  }

  async listAllSubscriptions({ search = '', status = '', page = 1, pageSize = 25 } = {}) {
    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 100);
    const where = [];
    const params = [];

    if (status) {
      params.push(status);
      where.push(`us.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search.trim().toLowerCase()}%`);
      where.push(`(LOWER(u.username) LIKE $${params.length} OR LOWER(u.email) LIKE $${params.length})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    params.push(ps, (p - 1) * ps);

    const rowsRes = await query(
      `SELECT us.*, u.username, u.email, p.code AS plan_code, p.name AS plan_name
       FROM user_subscriptions us
       INNER JOIN users u ON u.id = us.user_id
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       ${whereSql}
       ORDER BY us.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    return rowsRes.rows;
  }

  async suspendSubscription(subscriptionId, reason, actor) {
    if (!isUuid(subscriptionId)) throw new NotFoundException('Subscription not found');
    const updated = await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Suspended', suspended_at = now(), suspension_reason = $2, auto_renew = FALSE, updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [subscriptionId, reason || 'Suspended by administrator'],
      );
      if (!res.rows[0]) throw new NotFoundException('Subscription not found');
      const sub = res.rows[0];
      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, new_status, metadata)
         VALUES ($1, $2, $3, 'suspended', 'Suspended', $4)`,
        [sub.id, sub.user_id, sub.plan_id, JSON.stringify({ actorId: actor.userId, reason })],
      );
      await client.query('UPDATE users SET is_premium = FALSE, updated_at = now() WHERE id = $1', [sub.user_id]);
      return sub;
    });
    logSecurityEvent('admin_subscription_suspended', { actorId: actor.userId, subscriptionId });
    return updated;
  }

  async reactivateSubscriptionAdmin(subscriptionId, actor) {
    if (!isUuid(subscriptionId)) throw new NotFoundException('Subscription not found');
    const updated = await withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE user_subscriptions
         SET status = 'Active', suspended_at = NULL, suspension_reason = NULL, updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [subscriptionId],
      );
      if (!res.rows[0]) throw new NotFoundException('Subscription not found');
      const sub = res.rows[0];
      await client.query(
        `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, new_status, metadata)
         VALUES ($1, $2, $3, 'admin_reactivated', 'Active', $4)`,
        [sub.id, sub.user_id, sub.plan_id, JSON.stringify({ actorId: actor.userId })],
      );
      if (sub.end_date && new Date(sub.end_date) > new Date()) {
        await client.query('UPDATE users SET is_premium = TRUE, updated_at = now() WHERE id = $1', [sub.user_id]);
      }
      return sub;
    });
    logSecurityEvent('admin_subscription_reactivated', { actorId: actor.userId, subscriptionId });
    return updated;
  }
}
