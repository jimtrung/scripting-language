import crypto from 'crypto';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  Discount,
  DiscountRedemption,
  User,
  Payment,
  UserSubscription,
  SubscriptionPlan,
  AdminAuditLog,
} from '../database/models';
import { logSecurityEvent } from '../security/security-logger';

const VALID_DISCOUNT_TYPES = new Set(['percentage', 'fixed']);
const VALID_PRODUCTS = new Set(['premium_monthly', 'premium_yearly']);
const CODE_REGEX = /^[A-Z0-9_-]{3,40}$/;

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

export function normalizeDiscountCode(raw) {
  return String(raw || '').trim().toUpperCase();
}

export function computeDiscountAmounts(originalAmount, discount) {
  const orig = Math.max(0, Math.round(Number(originalAmount) || 0));
  if (!discount) {
    return { originalAmount: orig, discountAmount: 0, finalAmount: orig };
  }

  let disc = 0;
  const val = Number(discount.discount_value || 0);
  if (discount.discount_type === 'percentage') {
    disc = Math.round((orig * val) / 100);
    if (
      discount.max_discount_amount !== null &&
      discount.max_discount_amount !== undefined &&
      Number(discount.max_discount_amount) >= 0
    ) {
      disc = Math.min(disc, Math.round(Number(discount.max_discount_amount)));
    }
  } else {
    disc = Math.round(val);
  }

  disc = Math.max(0, Math.min(orig, disc));
  const finalAmount = Math.max(0, orig - disc);
  return {
    originalAmount: orig,
    discountAmount: disc,
    finalAmount,
  };
}

function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  // Protect against spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function normalizeApplicableProducts(raw) {
  if (raw === undefined || raw === null) {
    return ['premium_monthly', 'premium_yearly'];
  }
  const arr = Array.isArray(raw) ? raw : [raw];
  const cleaned = [...new Set(arr.map((p) => String(p || '').trim()).filter((p) => VALID_PRODUCTS.has(p)))];
  if (cleaned.length === 0) {
    throw new BadRequestException(
      'applicableProducts must include at least one valid product (premium_monthly, premium_yearly)',
    );
  }
  return cleaned;
}

function parseNullableNumber(value, fieldName, { min = 0, allowZero = true, isInt = false } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new BadRequestException(`${fieldName} must be a valid number`);
  }
  if (isInt && !Number.isInteger(num)) {
    throw new BadRequestException(`${fieldName} must be an integer`);
  }
  if (allowZero ? num < min : num <= min) {
    throw new BadRequestException(
      `${fieldName} must be ${allowZero ? '>=' : '>'} ${min}`,
    );
  }
  return num;
}

function parseNullableDate(value, fieldName) {
  if (value === undefined || value === null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`${fieldName} must be a valid ISO date`);
  }
  return d;
}

function computeDiscountStatus(d, now = new Date()) {
  if (d.is_archived) return 'archived';
  if (!d.is_active) return 'inactive';
  if (d.expires_at && new Date(d.expires_at) <= now) return 'expired';
  if (d.starts_at && new Date(d.starts_at) > now) return 'scheduled';
  return 'active';
}

function formatDiscountDto(d, stats = null, now = new Date()) {
  const plain = toPlain(d);
  const confirmedCount = stats ? Number(stats.confirmedCount || 0) : Number(plain.confirmed_count || 0);
  const reservedCount = stats ? Number(stats.reservedCount || 0) : Number(plain.reserved_count || 0);
  const totalDiscountGranted = stats
    ? Number(stats.totalDiscountGranted || 0)
    : Number(plain.total_discount_granted || 0);

  return {
    id: plain.id,
    code: plain.code,
    description: plain.description || '',
    discount_type: plain.discount_type,
    discount_value: Number(plain.discount_value || 0),
    min_purchase_amount: Number(plain.min_purchase_amount || 0),
    max_discount_amount:
      plain.max_discount_amount !== null && plain.max_discount_amount !== undefined
        ? Number(plain.max_discount_amount)
        : null,
    max_total_redemptions:
      plain.max_total_redemptions !== null && plain.max_total_redemptions !== undefined
        ? Number(plain.max_total_redemptions)
        : null,
    max_redemptions_per_user:
      plain.max_redemptions_per_user !== null && plain.max_redemptions_per_user !== undefined
        ? Number(plain.max_redemptions_per_user)
        : null,
    starts_at: plain.starts_at || null,
    expires_at: plain.expires_at || null,
    is_active: Boolean(plain.is_active),
    is_archived: Boolean(plain.is_archived),
    first_time_only: Boolean(plain.first_time_only),
    applicable_products: Array.isArray(plain.applicable_products)
      ? plain.applicable_products
      : ['premium_monthly', 'premium_yearly'],
    created_by: plain.created_by || null,
    creator_username: plain.creator?.username || null,
    status: computeDiscountStatus(plain, now),
    usage_count: confirmedCount,
    reserved_count: reservedCount,
    total_discount_granted: totalDiscountGranted,
    created_at: plain.created_at,
    updated_at: plain.updated_at,
  };
}

@Injectable()
export class DiscountService {
  // ---------------------------------------------------------------------------
  // Reservation Expiration Maintenance
  // ---------------------------------------------------------------------------
  async releaseExpiredReservations(discountId = null, transaction = undefined) {
    const now = new Date();
    const where = {
      status: 'reserved',
      reservation_expires_at: { [Op.lte]: now },
    };
    if (discountId) {
      where.discount_id = discountId;
    }
    const [releasedCount] = await DiscountRedemption.update(
      {
        status: 'expired',
        released_at: now,
        release_reason: 'Checkout reservation expired',
        updated_at: now,
      },
      { where, transaction },
    );
    return Number(releasedCount || 0);
  }

  // ---------------------------------------------------------------------------
  // Eligibility & Validation Helpers (Shared by Preview + Atomic Reservation)
  // ---------------------------------------------------------------------------
  async _checkEligibility({
    discount,
    userId,
    productCode,
    originalAmount,
    now = new Date(),
    transaction = undefined,
  }) {
    if (!discount || discount.is_archived) {
      throw new NotFoundException('Discount code not found');
    }
    if (!discount.is_active) {
      throw new BadRequestException('This discount code is currently inactive');
    }
    if (discount.starts_at && new Date(discount.starts_at) > now) {
      throw new BadRequestException('This discount code is not active yet');
    }
    if (discount.expires_at && new Date(discount.expires_at) <= now) {
      throw new BadRequestException('This discount code has expired');
    }

    const applicable = Array.isArray(discount.applicable_products)
      ? discount.applicable_products
      : ['premium_monthly', 'premium_yearly'];
    if (productCode && !applicable.includes(productCode)) {
      throw new BadRequestException(
        'This discount code does not apply to the selected subscription plan',
      );
    }

    const minPurchase = Number(discount.min_purchase_amount || 0);
    if (Number(originalAmount) < minPurchase) {
      throw new BadRequestException(
        `Minimum purchase of ${minPurchase.toLocaleString('vi-VN')} VND is required for this code`,
      );
    }

    if (discount.first_time_only) {
      if (!isUuid(userId)) {
        throw new BadRequestException('Sign in to use a first-time subscriber discount');
      }
      const [priorSub, priorPayment] = await Promise.all([
        UserSubscription.findOne({
          where: {
            user_id: userId,
            status: { [Op.in]: ['Active', 'Cancelled', 'Expired', 'PastDue', 'Suspended'] },
          },
          attributes: ['id'],
          transaction,
        }),
        Payment.findOne({
          where: { user_id: userId, status: 'Succeeded' },
          attributes: ['id'],
          transaction,
        }),
      ]);
      if (priorSub || priorPayment) {
        throw new BadRequestException(
          'This discount code is only valid for first-time Premium subscribers',
        );
      }
    }

    // Expire stale reservations for this discount before counting active slots
    await this.releaseExpiredReservations(discount.id, transaction);

    const activeSlotWhere = {
      discount_id: discount.id,
      [Op.or]: [
        { status: 'confirmed' },
        { status: 'reserved', reservation_expires_at: { [Op.gt]: now } },
      ],
    };

    if (discount.max_total_redemptions !== null && discount.max_total_redemptions !== undefined) {
      const totalUsed = await DiscountRedemption.count({
        where: activeSlotWhere,
        transaction,
      });
      if (totalUsed >= Number(discount.max_total_redemptions)) {
        throw new BadRequestException('This discount code has reached its redemption limit');
      }
    }

    if (
      isUuid(userId) &&
      discount.max_redemptions_per_user !== null &&
      discount.max_redemptions_per_user !== undefined
    ) {
      const userUsed = await DiscountRedemption.count({
        where: { ...activeSlotWhere, user_id: userId },
        transaction,
      });
      if (userUsed >= Number(discount.max_redemptions_per_user)) {
        throw new BadRequestException(
          'You have already reached the usage limit for this discount code',
        );
      }
    }

    const amounts = computeDiscountAmounts(originalAmount, discount);
    if (amounts.discountAmount <= 0) {
      throw new BadRequestException('Discount code produces no savings for this order');
    }
    return amounts;
  }

  async _resolvePlanForValidation({ billingInterval = 'monthly', planCode = null }) {
    const code =
      planCode && VALID_PRODUCTS.has(planCode)
        ? planCode
        : String(billingInterval || 'monthly').toLowerCase() === 'yearly' ||
            String(billingInterval || 'monthly').toLowerCase() === 'annual'
          ? 'premium_yearly'
          : 'premium_monthly';

    const planModel = await SubscriptionPlan.findOne({
      where: { code, is_active: true },
    });
    if (!planModel) {
      throw new NotFoundException('Selected Premium plan is currently unavailable');
    }
    const plan = toPlain(planModel);
    const price = Number(plan.price || 0) > 0
      ? Number(plan.price)
      : code === 'premium_yearly'
        ? Number(plan.annual_price || 0)
        : Number(plan.monthly_price || 0);
    return { plan, code, price, currency: plan.currency || 'VND' };
  }

  // ---------------------------------------------------------------------------
  // User-Facing Validation & Discovery
  // ---------------------------------------------------------------------------
  async validateDiscountForUser({
    code,
    userId,
    billingInterval = 'monthly',
    planCode = null,
  }) {
    const normalized = normalizeDiscountCode(code);
    if (!normalized) {
      throw new BadRequestException('Please enter a discount code');
    }

    const { code: resolvedPlanCode, price, currency } = await this._resolvePlanForValidation({
      billingInterval,
      planCode,
    });

    const discountModel = await Discount.findOne({
      where: { code: normalized },
    });
    const discount = toPlain(discountModel);
    const amounts = await this._checkEligibility({
      discount,
      userId,
      productCode: resolvedPlanCode,
      originalAmount: price,
    });

    return {
      valid: true,
      discount_id: discount.id,
      code: discount.code,
      description: discount.description || '',
      discount_type: discount.discount_type,
      discount_value: Number(discount.discount_value),
      original_amount: amounts.originalAmount,
      discount_amount: amounts.discountAmount,
      final_amount: amounts.finalAmount,
      currency,
      plan_code: resolvedPlanCode,
    };
  }

  async listAvailableDiscountsForUser(userId, { billingInterval = 'monthly' } = {}) {
    const now = new Date();
    const { code: productCode, price } = await this._resolvePlanForValidation({
      billingInterval,
    });

    await this.releaseExpiredReservations();

    const candidates = await Discount.findAll({
      where: {
        is_active: true,
        is_archived: false,
        [Op.and]: [
          { [Op.or]: [{ starts_at: null }, { starts_at: { [Op.lte]: now } }] },
          { [Op.or]: [{ expires_at: null }, { expires_at: { [Op.gt]: now } }] },
        ],
      },
      order: [['created_at', 'DESC']],
      limit: 50,
    });

    const results = [];
    for (const model of candidates) {
      const d = toPlain(model);
      try {
        const amounts = await this._checkEligibility({
          discount: d,
          userId,
          productCode,
          originalAmount: price,
          now,
        });
        results.push({
          id: d.id,
          code: d.code,
          description: d.description || '',
          discount_type: d.discount_type,
          discount_value: Number(d.discount_value),
          min_purchase_amount: Number(d.min_purchase_amount || 0),
          max_discount_amount:
            d.max_discount_amount !== null && d.max_discount_amount !== undefined
              ? Number(d.max_discount_amount)
              : null,
          expires_at: d.expires_at || null,
          first_time_only: Boolean(d.first_time_only),
          applicable_products: d.applicable_products,
          estimated_discount: amounts.discountAmount,
          estimated_final_amount: amounts.finalAmount,
        });
      } catch {
        // Not eligible for this user / plan
      }
    }
    return results;
  }

  // ---------------------------------------------------------------------------
  // Atomic Reservation, Confirmation & Release (Checkout & Payment Lifecycle)
  // ---------------------------------------------------------------------------
  async reserveDiscountForCheckout({
    code,
    userId,
    productCode,
    originalAmount,
    currency = 'VND',
    paymentId,
    subscriptionId = null,
    reservationExpiresAt,
    transaction,
  }) {
    const normalized = normalizeDiscountCode(code);
    if (!normalized) {
      throw new BadRequestException('Discount code is required');
    }

    const execute = async (tx) => {
      const discountModel = await Discount.findOne({
        where: { code: normalized },
        lock: tx.LOCK.UPDATE,
        transaction: tx,
      });
      const discount = toPlain(discountModel);
      const now = new Date();

      const amounts = await this._checkEligibility({
        discount,
        userId,
        productCode,
        originalAmount,
        now,
        transaction: tx,
      });

      const exp =
        reservationExpiresAt instanceof Date
          ? reservationExpiresAt
          : new Date(reservationExpiresAt || Date.now() + 30 * 60 * 1000);

      const redemption = await DiscountRedemption.create(
        {
          discount_id: discount.id,
          user_id: userId,
          payment_id: paymentId,
          subscription_id: subscriptionId,
          status: 'reserved',
          original_amount: amounts.originalAmount,
          discount_amount: amounts.discountAmount,
          final_amount: amounts.finalAmount,
          currency,
          reserved_at: now,
          reservation_expires_at: exp,
        },
        { transaction: tx },
      );

      logSecurityEvent('discount_reserved', {
        discountId: discount.id,
        code: discount.code,
        userId,
        paymentId,
        discountAmount: amounts.discountAmount,
        finalAmount: amounts.finalAmount,
      });

      return {
        discount,
        redemption: toPlain(redemption),
        ...amounts,
      };
    };

    if (transaction) {
      return execute(transaction);
    }
    return withOrmTransaction(execute);
  }

  async attachPaymentToRedemption(redemptionId, paymentId, transaction = undefined) {
    if (!isUuid(redemptionId) || !isUuid(paymentId)) return null;
    await DiscountRedemption.update(
      { payment_id: paymentId, updated_at: new Date() },
      { where: { id: redemptionId }, transaction },
    );
    return true;
  }

  async confirmRedemptionForPayment(paymentId, transaction = undefined) {
    if (!isUuid(paymentId)) return null;
    const redemption = await DiscountRedemption.findOne({
      where: { payment_id: paymentId },
      lock: transaction ? transaction.LOCK.UPDATE : undefined,
      transaction,
    });
    if (!redemption) return null;
    if (redemption.status === 'confirmed') {
      return toPlain(redemption);
    }
    const now = new Date();
    const updated = await redemption.update(
      {
        status: 'confirmed',
        confirmed_at: now,
        released_at: null,
        release_reason: null,
        updated_at: now,
      },
      { transaction },
    );
    logSecurityEvent('discount_redemption_confirmed', {
      redemptionId: updated.id,
      discountId: updated.discount_id,
      paymentId,
      userId: updated.user_id,
      discountAmount: Number(updated.discount_amount || 0),
    });
    return toPlain(updated);
  }

  async releaseRedemptionForPayment(
    paymentId,
    reason = 'Payment did not complete',
    transaction = undefined,
    nextStatus = 'released',
  ) {
    if (!isUuid(paymentId)) return null;
    const redemption = await DiscountRedemption.findOne({
      where: { payment_id: paymentId, status: 'reserved' },
      lock: transaction ? transaction.LOCK.UPDATE : undefined,
      transaction,
    });
    if (!redemption) return null;
    const now = new Date();
    const status = nextStatus === 'expired' ? 'expired' : 'released';
    const updated = await redemption.update(
      {
        status,
        released_at: now,
        release_reason: String(reason || '').slice(0, 250) || 'Payment failed',
        updated_at: now,
      },
      { transaction },
    );
    logSecurityEvent('discount_redemption_released', {
      redemptionId: updated.id,
      discountId: updated.discount_id,
      paymentId,
      status,
      reason,
    });
    return toPlain(updated);
  }

  // ---------------------------------------------------------------------------
  // Admin Management APIs
  // ---------------------------------------------------------------------------
  _validateAdminPayload(data, { isUpdate = false } = {}) {
    const patch = {};

    if (!isUpdate || data.code !== undefined) {
      const code = normalizeDiscountCode(data.code);
      if (!CODE_REGEX.test(code)) {
        throw new BadRequestException(
          'Discount code must be 3-40 characters using letters, numbers, hyphens, or underscores',
        );
      }
      patch.code = code;
    }

    if (!isUpdate || data.description !== undefined) {
      patch.description = String(data.description || '').trim().slice(0, 500);
    }

    if (!isUpdate || data.discount_type !== undefined || data.discountType !== undefined) {
      const rawType = String(data.discount_type ?? data.discountType ?? '').trim().toLowerCase();
      if (!VALID_DISCOUNT_TYPES.has(rawType)) {
        throw new BadRequestException('discountType must be "percentage" or "fixed"');
      }
      patch.discount_type = rawType;
    }

    if (!isUpdate || data.discount_value !== undefined || data.discountValue !== undefined) {
      const rawVal = data.discount_value ?? data.discountValue;
      const val = parseNullableNumber(rawVal, 'discountValue', { min: 0, allowZero: false });
      if (val === null) {
        throw new BadRequestException('discountValue is required');
      }
      patch.discount_value = val;
    }

    if (patch.discount_type === 'percentage' && patch.discount_value !== undefined && patch.discount_value > 100) {
      throw new BadRequestException('Percentage discount value cannot exceed 100');
    }

    if (data.min_purchase_amount !== undefined || data.minPurchaseAmount !== undefined) {
      const minVal = parseNullableNumber(
        data.min_purchase_amount ?? data.minPurchaseAmount,
        'minPurchaseAmount',
        { min: 0, allowZero: true },
      );
      patch.min_purchase_amount = minVal ?? 0;
    } else if (!isUpdate) {
      patch.min_purchase_amount = 0;
    }

    if (data.max_discount_amount !== undefined || data.maxDiscountAmount !== undefined) {
      patch.max_discount_amount = parseNullableNumber(
        data.max_discount_amount ?? data.maxDiscountAmount,
        'maxDiscountAmount',
        { min: 0, allowZero: true },
      );
    }

    if (data.max_total_redemptions !== undefined || data.maxTotalRedemptions !== undefined) {
      patch.max_total_redemptions = parseNullableNumber(
        data.max_total_redemptions ?? data.maxTotalRedemptions,
        'maxTotalRedemptions',
        { min: 1, allowZero: true, isInt: true },
      );
    }

    if (data.max_redemptions_per_user !== undefined || data.maxRedemptionsPerUser !== undefined) {
      patch.max_redemptions_per_user = parseNullableNumber(
        data.max_redemptions_per_user ?? data.maxRedemptionsPerUser,
        'maxRedemptionsPerUser',
        { min: 1, allowZero: true, isInt: true },
      );
    } else if (!isUpdate) {
      patch.max_redemptions_per_user = 1;
    }

    if (data.starts_at !== undefined || data.startsAt !== undefined) {
      patch.starts_at = parseNullableDate(data.starts_at ?? data.startsAt, 'startsAt');
    }

    if (data.expires_at !== undefined || data.expiresAt !== undefined) {
      patch.expires_at = parseNullableDate(data.expires_at ?? data.expiresAt, 'expiresAt');
    }

    if (patch.starts_at && patch.expires_at && patch.expires_at <= patch.starts_at) {
      throw new BadRequestException('expiresAt must be later than startsAt');
    }

    if (data.is_active !== undefined || data.isActive !== undefined) {
      patch.is_active = Boolean(data.is_active ?? data.isActive);
    } else if (!isUpdate) {
      patch.is_active = true;
    }

    if (data.first_time_only !== undefined || data.firstTimeOnly !== undefined) {
      patch.first_time_only = Boolean(data.first_time_only ?? data.firstTimeOnly);
    } else if (!isUpdate) {
      patch.first_time_only = false;
    }

    if (data.applicable_products !== undefined || data.applicableProducts !== undefined) {
      patch.applicable_products = normalizeApplicableProducts(
        data.applicable_products ?? data.applicableProducts,
      );
    } else if (!isUpdate) {
      patch.applicable_products = ['premium_monthly', 'premium_yearly'];
    }

    return patch;
  }

  async _aggregateRedemptionStats(discountIds = []) {
    const map = new Map();
    if (!discountIds.length) return map;
    const now = new Date();
    const rows = await DiscountRedemption.findAll({
      where: { discount_id: { [Op.in]: discountIds } },
      attributes: ['discount_id', 'status', 'discount_amount', 'reservation_expires_at'],
    });
    for (const r of rows) {
      const id = r.discount_id;
      if (!map.has(id)) {
        map.set(id, { confirmedCount: 0, reservedCount: 0, totalDiscountGranted: 0 });
      }
      const entry = map.get(id);
      if (r.status === 'confirmed') {
        entry.confirmedCount += 1;
        entry.totalDiscountGranted += Number(r.discount_amount || 0);
      } else if (r.status === 'reserved' && new Date(r.reservation_expires_at) > now) {
        entry.reservedCount += 1;
      }
    }
    return map;
  }

  async listDiscounts({
    search = '',
    status = 'all',
    type = 'all',
    page = 1,
    pageSize = 20,
  } = {}) {
    await this.releaseExpiredReservations().catch(() => {});

    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 20, 1), 100);
    const where = {};

    if (search && String(search).trim()) {
      const q = String(search).trim();
      where[Op.or] = [
        { code: { [Op.iLike]: `%${q}%` } },
        { description: { [Op.iLike]: `%${q}%` } },
      ];
    }

    if (type && VALID_DISCOUNT_TYPES.has(String(type).toLowerCase())) {
      where.discount_type = String(type).toLowerCase();
    }

    const now = new Date();
    const normalizedStatus = String(status || 'all').toLowerCase();
    if (normalizedStatus === 'archived') {
      where.is_archived = true;
    } else if (normalizedStatus === 'active') {
      where.is_archived = false;
      where.is_active = true;
      where[Op.and] = [
        { [Op.or]: [{ starts_at: null }, { starts_at: { [Op.lte]: now } }] },
        { [Op.or]: [{ expires_at: null }, { expires_at: { [Op.gt]: now } }] },
      ];
    } else if (normalizedStatus === 'inactive') {
      where.is_archived = false;
      where.is_active = false;
    } else if (normalizedStatus === 'expired') {
      where.is_archived = false;
      where.expires_at = { [Op.lte]: now };
    } else if (normalizedStatus === 'scheduled') {
      where.is_archived = false;
      where.is_active = true;
      where.starts_at = { [Op.gt]: now };
    } else {
      // 'all' hides archived unless explicitly filtered
      where.is_archived = false;
    }

    const { count, rows } = await Discount.findAndCountAll({
      where,
      include: [{ model: User, as: 'creator', attributes: ['username'] }],
      order: [['created_at', 'DESC']],
      limit: ps,
      offset: (p - 1) * ps,
    });

    const ids = rows.map((r) => r.id);
    const statsMap = await this._aggregateRedemptionStats(ids);

    return {
      items: rows.map((r) => formatDiscountDto(r, statsMap.get(r.id), now)),
      total: Number(count || 0),
      page: p,
      pageSize: ps,
    };
  }

  async getDiscountById(id) {
    if (!isUuid(id)) {
      throw new NotFoundException('Discount not found');
    }
    const model = await Discount.findByPk(id, {
      include: [{ model: User, as: 'creator', attributes: ['username'] }],
    });
    if (!model) {
      throw new NotFoundException('Discount not found');
    }
    const statsMap = await this._aggregateRedemptionStats([id]);
    return formatDiscountDto(model, statsMap.get(id));
  }

  async createDiscount(data, actor, ip = null) {
    const payload = this._validateAdminPayload(data, { isUpdate: false });

    const existing = await Discount.findOne({
      where: { code: payload.code },
      attributes: ['id'],
    });
    if (existing) {
      throw new ConflictException(`Discount code "${payload.code}" already exists`);
    }

    const created = await Discount.create({
      ...payload,
      created_by: actor?.userId || null,
    });

    logSecurityEvent('admin_discount_created', {
      actorId: actor?.userId,
      discountId: created.id,
      code: created.code,
      type: created.discount_type,
      value: Number(created.discount_value),
      ip,
    });

    await AdminAuditLog.create({
      actor_id: actor?.userId || null,
      actor_role: actor?.role || 'admin',
      action: 'DISCOUNT_CREATED',
      target_type: 'discount',
      target_id: created.id,
      details_json: { code: created.code, type: created.discount_type, value: Number(created.discount_value) },
      ip_address: ip,
    }).catch(() => {});

    return formatDiscountDto(created);
  }

  async bulkGenerateDiscounts(data, actor, ip = null) {
    const count = Math.min(Math.max(parseInt(data.count, 10) || 1, 1), 100);
    const prefix = normalizeDiscountCode(data.prefix || 'PROMO').replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
    const randomLen = Math.min(Math.max(parseInt(data.length, 10) || 6, 4), 16);

    const basePayload = this._validateAdminPayload(
      { ...data, code: `${prefix || 'PROMO'}_SAMPLE` },
      { isUpdate: false },
    );
    delete basePayload.code;

    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const generateCode = () => {
      let suffix = '';
      for (let i = 0; i < randomLen; i += 1) {
        suffix += alphabet[crypto.randomInt(0, alphabet.length)];
      }
      return prefix ? `${prefix}-${suffix}` : suffix;
    };

    const createdItems = await withOrmTransaction(async (transaction) => {
      const codes = new Set();
      let guard = 0;
      while (codes.size < count && guard < count * 10) {
        guard += 1;
        codes.add(generateCode());
      }
      const existing = await Discount.findAll({
        where: { code: { [Op.in]: [...codes] } },
        attributes: ['code'],
        transaction,
      });
      const existingSet = new Set(existing.map((e) => e.code));
      const uniqueCodes = [...codes].filter((c) => !existingSet.has(c)).slice(0, count);

      const rows = [];
      for (const code of uniqueCodes) {
        const model = await Discount.create(
          {
            ...basePayload,
            code,
            created_by: actor?.userId || null,
          },
          { transaction },
        );
        rows.push(formatDiscountDto(model));
      }
      return rows;
    });

    logSecurityEvent('admin_discounts_bulk_generated', {
      actorId: actor?.userId,
      count: createdItems.length,
      prefix,
      ip,
    });

    return {
      generated: createdItems.length,
      items: createdItems,
    };
  }

  async updateDiscount(id, data, actor, ip = null) {
    if (!isUuid(id)) {
      throw new NotFoundException('Discount not found');
    }
    const model = await Discount.findByPk(id);
    if (!model) {
      throw new NotFoundException('Discount not found');
    }

    const patch = this._validateAdminPayload(data, { isUpdate: true });
    const nextType = patch.discount_type ?? model.discount_type;
    const nextValue = patch.discount_value ?? Number(model.discount_value);
    if (nextType === 'percentage' && nextValue > 100) {
      throw new BadRequestException('Percentage discount value cannot exceed 100');
    }

    const nextStarts = patch.starts_at !== undefined ? patch.starts_at : model.starts_at;
    const nextExpires = patch.expires_at !== undefined ? patch.expires_at : model.expires_at;
    if (nextStarts && nextExpires && new Date(nextExpires) <= new Date(nextStarts)) {
      throw new BadRequestException('expiresAt must be later than startsAt');
    }

    if (patch.code && patch.code !== model.code) {
      const conflict = await Discount.findOne({
        where: { code: patch.code, id: { [Op.ne]: id } },
        attributes: ['id'],
      });
      if (conflict) {
        throw new ConflictException(`Discount code "${patch.code}" already exists`);
      }
    }

    patch.updated_at = new Date();
    const updated = await model.update(patch);

    logSecurityEvent('admin_discount_updated', {
      actorId: actor?.userId,
      discountId: id,
      code: updated.code,
      ip,
    });

    const statsMap = await this._aggregateRedemptionStats([id]);
    return formatDiscountDto(updated, statsMap.get(id));
  }

  async deleteOrArchiveDiscount(id, actor, ip = null) {
    if (!isUuid(id)) {
      throw new NotFoundException('Discount not found');
    }
    const model = await Discount.findByPk(id);
    if (!model) {
      throw new NotFoundException('Discount not found');
    }

    const redemptionCount = await DiscountRedemption.count({
      where: { discount_id: id },
    });

    if (redemptionCount === 0) {
      const code = model.code;
      await model.destroy();
      logSecurityEvent('admin_discount_deleted', {
        actorId: actor?.userId,
        discountId: id,
        code,
        ip,
      });
      return { id, code, action: 'deleted', message: 'Unused discount code deleted' };
    }

    await model.update({
      is_active: false,
      is_archived: true,
      updated_at: new Date(),
    });
    logSecurityEvent('admin_discount_archived', {
      actorId: actor?.userId,
      discountId: id,
      code: model.code,
      redemptionCount,
      ip,
    });
    return {
      id,
      code: model.code,
      action: 'archived',
      message: 'Discount code has redemption history and was archived instead of deleted',
    };
  }

  async getDiscountRedemptions(id, { page = 1, pageSize = 20, status = '' } = {}) {
    if (!isUuid(id)) {
      throw new NotFoundException('Discount not found');
    }
    const discount = await Discount.findByPk(id, { attributes: ['id', 'code'] });
    if (!discount) {
      throw new NotFoundException('Discount not found');
    }

    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 20, 1), 100);
    const where = { discount_id: id };
    if (status && ['reserved', 'confirmed', 'released', 'expired'].includes(status)) {
      where.status = status;
    }

    const { count, rows } = await DiscountRedemption.findAndCountAll({
      where,
      include: [
        { model: User, as: 'user', attributes: ['id', 'username', 'email'] },
        { model: Payment, as: 'payment', attributes: ['id', 'reference_code', 'provider', 'status'] },
      ],
      order: [['created_at', 'DESC']],
      limit: ps,
      offset: (p - 1) * ps,
    });

    return {
      discount: toPlain(discount),
      items: rows.map((r) => {
        const plain = toPlain(r);
        return {
          id: plain.id,
          discount_id: plain.discount_id,
          user_id: plain.user_id,
          username: plain.user?.username || null,
          email: plain.user?.email || null,
          payment_id: plain.payment_id,
          payment_reference: plain.payment?.reference_code || null,
          payment_provider: plain.payment?.provider || null,
          payment_status: plain.payment?.status || null,
          status: plain.status,
          original_amount: Number(plain.original_amount || 0),
          discount_amount: Number(plain.discount_amount || 0),
          final_amount: Number(plain.final_amount || 0),
          currency: plain.currency,
          reserved_at: plain.reserved_at,
          reservation_expires_at: plain.reservation_expires_at,
          confirmed_at: plain.confirmed_at,
          released_at: plain.released_at,
          release_reason: plain.release_reason,
          created_at: plain.created_at,
        };
      }),
      total: Number(count || 0),
      page: p,
      pageSize: ps,
    };
  }

  async getDiscountAnalytics() {
    await this.releaseExpiredReservations().catch(() => {});
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [allDiscounts, allRedemptions] = await Promise.all([
      Discount.findAll({ order: [['created_at', 'DESC']] }),
      DiscountRedemption.findAll({
        attributes: [
          'discount_id',
          'status',
          'original_amount',
          'discount_amount',
          'final_amount',
          'confirmed_at',
          'reservation_expires_at',
          'created_at',
        ],
      }),
    ]);

    let activeCodes = 0;
    let expiredCodes = 0;
    let archivedCodes = 0;
    const codeById = new Map();
    for (const d of allDiscounts) {
      const plain = toPlain(d);
      codeById.set(plain.id, plain);
      const st = computeDiscountStatus(plain, now);
      if (st === 'active') activeCodes += 1;
      else if (st === 'expired') expiredCodes += 1;
      else if (st === 'archived') archivedCodes += 1;
    }

    let confirmedRedemptions = 0;
    let activeReservations = 0;
    let releasedOrExpired = 0;
    let totalDiscountGranted = 0;
    let totalRevenueAfterDiscount = 0;
    const perCode = new Map();
    const dailyMap = new Map();

    for (const r of allRedemptions) {
      if (r.status === 'confirmed') {
        confirmedRedemptions += 1;
        const discAmt = Number(r.discount_amount || 0);
        const finalAmt = Number(r.final_amount || 0);
        totalDiscountGranted += discAmt;
        totalRevenueAfterDiscount += finalAmt;

        if (!perCode.has(r.discount_id)) {
          const d = codeById.get(r.discount_id);
          perCode.set(r.discount_id, {
            id: r.discount_id,
            code: d?.code || 'UNKNOWN',
            discount_type: d?.discount_type || 'fixed',
            discount_value: Number(d?.discount_value || 0),
            redemptions: 0,
            total_discount_granted: 0,
          });
        }
        const entry = perCode.get(r.discount_id);
        entry.redemptions += 1;
        entry.total_discount_granted += discAmt;

        const dt = new Date(r.confirmed_at || r.created_at);
        if (dt >= thirtyDaysAgo) {
          const dayKey = dt.toISOString().slice(0, 10);
          if (!dailyMap.has(dayKey)) {
            dailyMap.set(dayKey, { date: dayKey, redemptions: 0, discount_granted: 0 });
          }
          dailyMap.get(dayKey).redemptions += 1;
          dailyMap.get(dayKey).discount_granted += discAmt;
        }
      } else if (r.status === 'reserved' && new Date(r.reservation_expires_at) > now) {
        activeReservations += 1;
      } else {
        releasedOrExpired += 1;
      }
    }

    const topCodes = [...perCode.values()]
      .sort((a, b) => b.redemptions - a.redemptions || b.total_discount_granted - a.total_discount_granted)
      .slice(0, 10);

    const dailyTrend = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));

    return {
      total_codes: allDiscounts.length,
      active_codes: activeCodes,
      expired_codes: expiredCodes,
      archived_codes: archivedCodes,
      confirmed_redemptions: confirmedRedemptions,
      active_reservations: activeReservations,
      released_or_expired: releasedOrExpired,
      total_discount_granted: totalDiscountGranted,
      total_revenue_after_discount: totalRevenueAfterDiscount,
      top_codes: topCodes,
      daily_trend: dailyTrend,
    };
  }

  async exportDiscountsCsv() {
    const discounts = await Discount.findAll({
      include: [{ model: User, as: 'creator', attributes: ['username'] }],
      order: [['created_at', 'DESC']],
    });
    const statsMap = await this._aggregateRedemptionStats(discounts.map((d) => d.id));
    const now = new Date();

    const header = [
      'Code',
      'Description',
      'Type',
      'Value',
      'Status',
      'Min Purchase (VND)',
      'Max Discount (VND)',
      'Confirmed Redemptions',
      'Max Total Redemptions',
      'Max Per User',
      'Total Discount Granted (VND)',
      'First Time Only',
      'Applicable Products',
      'Starts At',
      'Expires At',
      'Created By',
      'Created At',
    ];

    const lines = [header.map(escapeCsvCell).join(',')];
    for (const model of discounts) {
      const dto = formatDiscountDto(model, statsMap.get(model.id), now);
      lines.push(
        [
          dto.code,
          dto.description,
          dto.discount_type,
          dto.discount_value,
          dto.status,
          dto.min_purchase_amount,
          dto.max_discount_amount ?? '',
          dto.usage_count,
          dto.max_total_redemptions ?? 'Unlimited',
          dto.max_redemptions_per_user ?? 'Unlimited',
          dto.total_discount_granted,
          dto.first_time_only ? 'Yes' : 'No',
          dto.applicable_products.join(';'),
          dto.starts_at ? new Date(dto.starts_at).toISOString() : '',
          dto.expires_at ? new Date(dto.expires_at).toISOString() : '',
          dto.creator_username || dto.created_by || '',
          dto.created_at ? new Date(dto.created_at).toISOString() : '',
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
    return lines.join('\r\n');
  }
}
