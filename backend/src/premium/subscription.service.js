import {
  Injectable,
  Dependencies,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  SubscriptionPlan,
  SubscriptionFeature,
  UserSubscription,
  SubscriptionHistory,
} from '../database/models';
import { EntitlementService, ALL_PREMIUM_FEATURES } from './entitlement.service';
import { PaymentService } from './payment.service';
import { logSecurityEvent } from '../security/security-logger';

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

export function normalizeInterval(raw) {
  const val = String(raw || 'monthly').trim().toLowerCase();
  if (val === 'yearly' || val === 'annual') return 'yearly';
  if (val === 'monthly') return 'monthly';
  throw new BadRequestException('billingInterval must be "monthly" or "yearly"');
}

function planCodeForInterval(interval) {
  return interval === 'yearly' ? 'premium_yearly' : 'premium_monthly';
}

function resolvePlanPrice(p) {
  const explicit = Number(p.price || 0);
  if (explicit > 0) return explicit;
  const isYearly = p.billing_interval === 'yearly' || p.billing_interval === 'annual';
  return Number(isYearly ? p.annual_price : p.monthly_price) || 0;
}

function resolveDurationMonths(p) {
  if (p.duration_months) return Number(p.duration_months);
  return p.billing_interval === 'yearly' || p.billing_interval === 'annual' ? 12 : 1;
}

const STATUS_PRIORITY = {
  Active: 1,
  Cancelled: 2,
  PastDue: 3,
  Pending: 4,
};

@Injectable()
@Dependencies(EntitlementService, PaymentService)
export class SubscriptionService {
  constructor(entitlementService, paymentService) {
    this.entitlementService = entitlementService;
    this.paymentService = paymentService;
  }

  async getPlans(includeInactive = false) {
    const where = {
      code: { [Op.in]: ['premium_monthly', 'premium_yearly'] },
    };
    if (!includeInactive) {
      where.is_active = true;
    }

    const [planModels, featModels] = await Promise.all([
      SubscriptionPlan.findAll({
        where,
        order: [
          ['display_order', 'ASC'],
          ['created_at', 'ASC'],
        ],
      }),
      SubscriptionFeature.findAll({
        attributes: ['code', 'name', 'description'],
        order: [['code', 'ASC']],
      }),
    ]);

    const features =
      featModels.length > 0
        ? featModels.map(toPlain)
        : ALL_PREMIUM_FEATURES.map((code) => ({
            code,
            name: code.replace(/_/g, ' '),
            description: '',
          }));

    return planModels.map((model) => {
      const p = toPlain(model);
      return {
        ...p,
        billing_interval: p.billing_interval === 'annual' ? 'yearly' : p.billing_interval,
        price: resolvePlanPrice(p),
        duration_months: resolveDurationMonths(p),
        features,
      };
    });
  }

  async _getActivePlanByInterval(interval) {
    const code = planCodeForInterval(interval);
    const planModel = await SubscriptionPlan.findOne({
      where: { code, is_active: true },
    });
    if (!planModel) {
      throw new NotFoundException(`Premium ${interval} billing option is currently unavailable`);
    }
    const plan = toPlain(planModel);
    return {
      ...plan,
      billing_interval: interval,
      price: resolvePlanPrice(plan),
      duration_months: resolveDurationMonths(plan),
    };
  }

  async getMySubscription(userId) {
    const entitlements = await this.entitlementService.getUserEntitlements(userId);
    const subModels = await UserSubscription.findAll({
      where: { user_id: userId },
      include: [
        { model: SubscriptionPlan, as: 'plan', required: true, attributes: ['code', 'name'] },
        { model: SubscriptionPlan, as: 'pendingPlan', required: false, attributes: ['code', 'billing_interval'] },
      ],
      order: [['created_at', 'DESC']],
    });

    const sorted = subModels.map(toPlain).sort((a, b) => {
      const pa = STATUS_PRIORITY[a.status] || 5;
      const pb = STATUS_PRIORITY[b.status] || 5;
      if (pa !== pb) return pa - pb;
      return new Date(b.created_at) - new Date(a.created_at);
    });

    const row = sorted[0] || null;
    const subscription = row
      ? {
          ...row,
          plan_code: row.plan?.code || row.plan_code,
          plan_name: 'Premium',
          pending_plan_code: row.pendingPlan?.code || row.pending_plan_code || null,
          pending_billing_interval:
            row.pendingPlan?.billing_interval || row.pending_billing_interval || null,
          billing_interval: row.billing_interval === 'annual' ? 'yearly' : row.billing_interval,
          amount_paid: Number(row.amount || 0),
        }
      : null;

    return { subscription, entitlements };
  }

  async getHistory(userId) {
    const rows = await SubscriptionHistory.findAll({
      where: { user_id: userId },
      include: [{ model: SubscriptionPlan, as: 'plan', attributes: ['code', 'name'] }],
      order: [['created_at', 'DESC']],
      limit: 50,
    });
    return rows.map((m) => {
      const r = toPlain(m);
      return {
        ...r,
        plan_code: r.plan?.code || r.plan_code || null,
        plan_name: r.plan?.name || r.plan_name || null,
        action: r.event_type,
        new_plan_name: r.plan?.name || r.plan_name || 'Premium',
      };
    });
  }

  async checkout(
    userId,
    {
      billingInterval = 'monthly',
      provider = 'vnpay',
      idempotencyKey = null,
      discountCode = null,
      discount_code = null,
    } = {},
  ) {
    const interval = normalizeInterval(billingInterval);
    const plan = await this._getActivePlanByInterval(interval);
    const appliedDiscountCode = discountCode || discount_code || null;

    const active = await UserSubscription.findOne({
      where: {
        user_id: userId,
        status: 'Active',
        end_date: { [Op.gt]: new Date() },
      },
      attributes: ['id'],
    });
    if (active) {
      throw new ConflictException(
        'You already have an active Premium subscription. Use renew or change billing interval instead.',
      );
    }

    const pendingSubModel = await UserSubscription.create({
      user_id: userId,
      plan_id: plan.id,
      status: 'Pending',
      billing_interval: interval,
      amount: plan.price,
      currency: plan.currency,
      auto_renew: false,
    });
    const pendingSub = toPlain(pendingSubModel);

    let payment;
    try {
      payment = await this.paymentService.createPayment({
        userId,
        subscriptionId: pendingSub.id,
        planId: plan.id,
        productCode: plan.code,
        billingInterval: interval,
        provider,
        amount: plan.price,
        currency: plan.currency,
        idempotencyKey,
        discountCode: appliedDiscountCode,
        description: `Resonance Premium (${interval === 'yearly' ? 'Yearly' : 'Monthly'})`,
      });
    } catch (err) {
      await UserSubscription.update(
        { status: 'Expired', updated_at: new Date() },
        { where: { id: pendingSub.id, status: 'Pending' } },
      ).catch(() => {});
      throw err;
    }

    const activatedImmediately = payment.status === 'Succeeded';
    let resolvedSubscription = pendingSub;
    let entitlements = null;
    if (activatedImmediately) {
      const freshSub = await UserSubscription.findByPk(payment.subscription_id || pendingSub.id);
      if (freshSub) resolvedSubscription = toPlain(freshSub);
      entitlements = await this.entitlementService.getUserEntitlements(userId);
    }

    return {
      activatedImmediately,
      subscription: resolvedSubscription,
      entitlements,
      payment,
      plan,
      billingInterval: interval,
      checkoutUrl: payment.checkout_url,
      qrCodeUrl: payment.qr_code_url,
      bankInfo: payment.bank_info,
      pricing: {
        original_amount: Number(payment.original_amount ?? plan.price),
        discount_amount: Number(payment.discount_amount || 0),
        final_amount: Number(payment.amount),
        discount_code: payment.discount_code || null,
        currency: payment.currency || plan.currency,
      },
    };
  }

  async switchBillingInterval(
    userId,
    {
      billingInterval,
      provider = 'vnpay',
      idempotencyKey = null,
      discountCode = null,
      discount_code = null,
    } = {},
  ) {
    const targetInterval = normalizeInterval(billingInterval);
    const targetPlan = await this._getActivePlanByInterval(targetInterval);

    const activeModel = await UserSubscription.findOne({
      where: {
        user_id: userId,
        status: 'Active',
        end_date: { [Op.gt]: new Date() },
      },
      order: [['end_date', 'DESC']],
    });
    if (!activeModel) {
      throw new BadRequestException('No active Premium subscription to switch');
    }
    const active = toPlain(activeModel);

    const currentInterval =
      active.billing_interval === 'annual' ? 'yearly' : active.billing_interval;
    if (currentInterval === targetInterval) {
      throw new BadRequestException(
        `Your subscription is already billed ${targetInterval}`,
      );
    }

    if (currentInterval === 'yearly' && targetInterval === 'monthly') {
      const updatedModel = await activeModel.update({
        pending_plan_id: targetPlan.id,
        updated_at: new Date(),
      });

      await SubscriptionHistory.create({
        subscription_id: active.id,
        user_id: userId,
        plan_id: targetPlan.id,
        event_type: 'billing_switch_scheduled',
        previous_status: 'Active',
        new_status: 'Active',
        metadata: {
          fromInterval: 'yearly',
          toInterval: 'monthly',
          effectiveDate: active.end_date,
        },
      });

      return {
        scheduled: true,
        subscription: toPlain(updatedModel),
        effectiveDate: active.end_date,
        message:
          'Billing switch to Monthly scheduled for the end of your current yearly billing period.',
      };
    }

    const payment = await this.paymentService.createPayment({
      userId,
      subscriptionId: active.id,
      planId: targetPlan.id,
      productCode: targetPlan.code,
      billingInterval: 'yearly',
      provider,
      amount: targetPlan.price,
      currency: targetPlan.currency,
      idempotencyKey,
      discountCode: discountCode || discount_code || null,
      description: 'Resonance Premium — Switch to Yearly Billing',
    });

    const activatedImmediately = payment.status === 'Succeeded';
    let resolvedSubscription = active;
    let entitlements = null;
    if (activatedImmediately) {
      const freshSub = await UserSubscription.findByPk(payment.subscription_id || active.id);
      if (freshSub) resolvedSubscription = toPlain(freshSub);
      entitlements = await this.entitlementService.getUserEntitlements(userId);
    }

    return {
      scheduled: false,
      activatedImmediately,
      subscription: resolvedSubscription,
      entitlements,
      payment,
      plan: targetPlan,
      billingInterval: 'yearly',
      checkoutUrl: payment.checkout_url,
      qrCodeUrl: payment.qr_code_url,
      bankInfo: payment.bank_info,
      pricing: {
        original_amount: Number(payment.original_amount ?? targetPlan.price),
        discount_amount: Number(payment.discount_amount || 0),
        final_amount: Number(payment.amount),
        discount_code: payment.discount_code || null,
        currency: payment.currency || targetPlan.currency,
      },
    };
  }

  async cancel(userId, reason = '') {
    return withOrmTransaction(async (transaction) => {
      const subModel = await UserSubscription.findOne({
        where: {
          user_id: userId,
          status: 'Active',
          end_date: { [Op.gt]: new Date() },
        },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!subModel) {
        throw new BadRequestException('No active Premium subscription to cancel');
      }

      const now = new Date();
      const updated = await subModel.update(
        {
          status: 'Cancelled',
          auto_renew: false,
          cancelled_at: now,
          updated_at: now,
        },
        { transaction },
      );

      await SubscriptionHistory.create(
        {
          subscription_id: subModel.id,
          user_id: userId,
          plan_id: subModel.plan_id,
          event_type: 'cancelled',
          previous_status: 'Active',
          new_status: 'Cancelled',
          metadata: { reason },
        },
        { transaction },
      );

      return {
        subscription: toPlain(updated),
        message: 'Subscription cancelled. Premium access remains active until the end of your paid period.',
      };
    });
  }

  async reactivate(userId) {
    return withOrmTransaction(async (transaction) => {
      const subModel = await UserSubscription.findOne({
        where: {
          user_id: userId,
          status: 'Cancelled',
          end_date: { [Op.gt]: new Date() },
        },
        order: [['end_date', 'DESC']],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!subModel) {
        throw new BadRequestException('No cancelled subscription eligible for reactivation');
      }

      const updated = await subModel.update(
        {
          status: 'Active',
          auto_renew: true,
          cancelled_at: null,
          updated_at: new Date(),
        },
        { transaction },
      );

      await SubscriptionHistory.create(
        {
          subscription_id: subModel.id,
          user_id: userId,
          plan_id: subModel.plan_id,
          event_type: 'reactivated',
          previous_status: 'Cancelled',
          new_status: 'Active',
        },
        { transaction },
      );

      return { subscription: toPlain(updated) };
    });
  }

  async renew(
    userId,
    {
      billingInterval = null,
      provider = 'vnpay',
      idempotencyKey = null,
      discountCode = null,
      discount_code = null,
    } = {},
  ) {
    const appliedDiscountCode = discountCode || discount_code || null;
    const subModel = await UserSubscription.findOne({
      where: {
        user_id: userId,
        status: { [Op.in]: ['Active', 'Cancelled', 'Expired'] },
      },
      order: [
        ['end_date', 'DESC'],
        ['created_at', 'DESC'],
      ],
    });
    if (!subModel) {
      return this.checkout(userId, {
        billingInterval: billingInterval || 'monthly',
        provider,
        idempotencyKey,
        discountCode: appliedDiscountCode,
      });
    }

    const sub = toPlain(subModel);
    const interval = normalizeInterval(billingInterval || sub.billing_interval || 'monthly');
    const plan = await this._getActivePlanByInterval(interval);

    const payment = await this.paymentService.createPayment({
      userId,
      subscriptionId: sub.id,
      planId: plan.id,
      productCode: plan.code,
      billingInterval: interval,
      provider,
      amount: plan.price,
      currency: plan.currency,
      idempotencyKey,
      discountCode: appliedDiscountCode,
      description: `Resonance Premium Renewal (${interval === 'yearly' ? 'Yearly' : 'Monthly'})`,
    });

    const activatedImmediately = payment.status === 'Succeeded';
    let resolvedSubscription = sub;
    let entitlements = null;
    if (activatedImmediately) {
      const freshSub = await UserSubscription.findByPk(payment.subscription_id || sub.id);
      if (freshSub) resolvedSubscription = toPlain(freshSub);
      entitlements = await this.entitlementService.getUserEntitlements(userId);
    }

    return {
      activatedImmediately,
      subscription: resolvedSubscription,
      entitlements,
      payment,
      plan,
      billingInterval: interval,
      checkoutUrl: payment.checkout_url,
      qrCodeUrl: payment.qr_code_url,
      bankInfo: payment.bank_info,
      pricing: {
        original_amount: Number(payment.original_amount ?? plan.price),
        discount_amount: Number(payment.discount_amount || 0),
        final_amount: Number(payment.amount),
        discount_code: payment.discount_code || null,
        currency: payment.currency || plan.currency,
      },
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

    const planModel = await SubscriptionPlan.findOne({
      where: {
        id: planId,
        code: { [Op.in]: ['premium_monthly', 'premium_yearly'] },
      },
    });
    if (!planModel) throw new NotFoundException('Premium billing plan not found');

    const patch = { updated_at: new Date() };
    if (data.name !== undefined && data.name !== null) patch.name = data.name;
    if (data.description !== undefined && data.description !== null) patch.description = data.description;
    if (numericPrice !== undefined) {
      patch.price = numericPrice;
      if (planModel.billing_interval === 'monthly') {
        patch.monthly_price = numericPrice;
      } else if (['yearly', 'annual'].includes(planModel.billing_interval)) {
        patch.annual_price = numericPrice;
      }
    }
    if (data.is_active !== undefined) patch.is_active = Boolean(data.is_active);

    const updated = await planModel.update(patch);
    const plain = toPlain(updated);

    logSecurityEvent('admin_plan_updated', {
      actorId: actor.userId,
      planId,
      code: plain.code,
      price: Number(plain.price),
      isActive: plain.is_active,
    });
    return plain;
  }

  async listAllSubscriptions({ search = '', status = '', page = 1, pageSize = 25 } = {}) {
    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 100);
    const where = {};
    if (status) where.status = status;

    const userWhere = search
      ? {
          [Op.or]: [
            { username: { [Op.iLike]: `%${search.trim()}%` } },
            { email: { [Op.iLike]: `%${search.trim()}%` } },
          ],
        }
      : undefined;

    const rows = await UserSubscription.findAll({
      where,
      include: [
        {
          model: User,
          as: 'user',
          required: true,
          attributes: ['username', 'email'],
          ...(userWhere ? { where: userWhere } : {}),
        },
        {
          model: SubscriptionPlan,
          as: 'plan',
          required: true,
          attributes: ['code', 'name'],
        },
      ],
      order: [['created_at', 'DESC']],
      limit: ps,
      offset: (p - 1) * ps,
    });

    return rows.map((m) => {
      const r = toPlain(m);
      return {
        ...r,
        username: r.user?.username || r.username,
        email: r.user?.email || r.email,
        plan_code: r.plan?.code || r.plan_code,
        plan_name: r.plan?.name || r.plan_name,
      };
    });
  }

  async suspendSubscription(subscriptionId, reason, actor) {
    if (!isUuid(subscriptionId)) throw new NotFoundException('Subscription not found');
    const updated = await withOrmTransaction(async (transaction) => {
      const subModel = await UserSubscription.findByPk(subscriptionId, { transaction });
      if (!subModel) throw new NotFoundException('Subscription not found');

      const now = new Date();
      const saved = await subModel.update(
        {
          status: 'Suspended',
          suspended_at: now,
          suspension_reason: reason || 'Suspended by administrator',
          auto_renew: false,
          updated_at: now,
        },
        { transaction },
      );
      const sub = toPlain(saved);

      await SubscriptionHistory.create(
        {
          subscription_id: sub.id,
          user_id: sub.user_id,
          plan_id: sub.plan_id,
          event_type: 'suspended',
          new_status: 'Suspended',
          metadata: { actorId: actor.userId, reason },
        },
        { transaction },
      );
      await User.update(
        { is_premium: false, updated_at: now },
        { where: { id: sub.user_id }, transaction },
      );
      return sub;
    });
    logSecurityEvent('admin_subscription_suspended', { actorId: actor.userId, subscriptionId });
    return updated;
  }

  async reactivateSubscriptionAdmin(subscriptionId, actor) {
    if (!isUuid(subscriptionId)) throw new NotFoundException('Subscription not found');
    const updated = await withOrmTransaction(async (transaction) => {
      const subModel = await UserSubscription.findByPk(subscriptionId, { transaction });
      if (!subModel) throw new NotFoundException('Subscription not found');

      const now = new Date();
      const saved = await subModel.update(
        {
          status: 'Active',
          suspended_at: null,
          suspension_reason: null,
          updated_at: now,
        },
        { transaction },
      );
      const sub = toPlain(saved);

      await SubscriptionHistory.create(
        {
          subscription_id: sub.id,
          user_id: sub.user_id,
          plan_id: sub.plan_id,
          event_type: 'admin_reactivated',
          new_status: 'Active',
          metadata: { actorId: actor.userId },
        },
        { transaction },
      );
      if (sub.end_date && new Date(sub.end_date) > now) {
        await User.update(
          { is_premium: true, updated_at: now },
          { where: { id: sub.user_id }, transaction },
        );
      }
      return sub;
    });
    logSecurityEvent('admin_subscription_reactivated', { actorId: actor.userId, subscriptionId });
    return updated;
  }
}
