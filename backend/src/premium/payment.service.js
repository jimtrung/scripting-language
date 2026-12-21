import crypto from 'crypto';
import {
  Injectable,
  Dependencies,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  Payment,
  PaymentTransaction,
  PaymentWebhookEvent,
  SubscriptionPlan,
  UserSubscription,
  SubscriptionHistory,
} from '../database/models';
import { parseOptionalTimestamp } from '../database/timestamp';
import {
  getPaymentProvider,
  SUPPORTED_PAYMENT_PROVIDERS,
  maskAccountNumber,
} from './payment-provider';
import { DiscountService } from './discount.service';
import { logSecurityEvent } from '../security/security-logger';
import { sendEmail } from '../auth/mailer';

const PAYMENT_TTL_MS = {
  momo: 15 * 60 * 1000,
  sepay: 30 * 60 * 1000,
};

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

function generateReferenceCode() {
  const prefix = (process.env.SEPAY_PAYMENT_CODE_PREFIX || 'RES')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '') || 'RES';
  // Fixed-length 10-char uppercase alphanumeric suffix (fits SePay payment-code structure min=max)
  const rand = crypto.randomBytes(5).toString('hex').toUpperCase();
  return `${prefix}${rand}`;
}

export function computePeriodEnd(startDate, billingInterval) {
  const end = new Date(startDate.getTime());
  const normalized = String(billingInterval || 'monthly').toLowerCase();
  if (normalized === 'yearly' || normalized === 'annual') {
    end.setUTCFullYear(end.getUTCFullYear() + 1);
  } else {
    end.setUTCMonth(end.getUTCMonth() + 1);
  }
  return end;
}

@Injectable()
@Dependencies(DiscountService)
export class PaymentService {
  constructor(discountService) {
    this.discountService = discountService || new DiscountService();
  }

  async createPayment({
    userId,
    subscriptionId = null,
    planId = null,
    productCode = null,
    billingInterval = 'monthly',
    provider = 'momo',
    amount,
    currency = 'VND',
    description = 'Resonance Premium Subscription',
    idempotencyKey = null,
    discountCode = null,
  }) {
    if (!isUuid(userId)) {
      throw new BadRequestException('Valid userId is required');
    }
    const normalizedProvider = String(provider || 'sepay').trim().toLowerCase();
    if (!SUPPORTED_PAYMENT_PROVIDERS.includes(normalizedProvider)) {
      throw new BadRequestException(
        'Unsupported payment provider. Supported providers: momo, sepay.',
      );
    }
    provider = normalizedProvider;
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 0) {
      throw new BadRequestException('Payment amount must be a non-negative number');
    }

    if (subscriptionId) {
      if (!isUuid(subscriptionId)) {
        throw new BadRequestException('Invalid subscriptionId');
      }
      const ownedSub = await UserSubscription.findByPk(subscriptionId, {
        attributes: ['id', 'user_id'],
      });
      if (ownedSub && ownedSub.user_id && ownedSub.user_id !== userId) {
        throw new ForbiddenException('You do not have permission to attach a payment to this subscription');
      }
    }

    if (idempotencyKey) {
      const existing = await Payment.findOne({
        where: { idempotency_key: idempotencyKey, user_id: userId },
      });
      if (existing) {
        return toPlain(existing);
      }
    }

    const paymentId = crypto.randomUUID();
    const referenceCode = generateReferenceCode();
    const expiresAt = new Date(
      Date.now() + (PAYMENT_TTL_MS[provider] || 15 * 60 * 1000),
    );
    const cleanDiscountCode =
      typeof discountCode === 'string' && discountCode.trim() ? discountCode.trim() : null;

    if (!cleanDiscountCode) {
      if (numericAmount === 0) {
        const now = new Date();
        const freePayment = await withOrmTransaction(async (transaction) => {
          const payModel = await Payment.create(
            {
              id: paymentId,
              user_id: userId,
              subscription_id: subscriptionId,
              plan_id: planId,
              billing_interval: billingInterval,
              provider,
              status: 'Succeeded',
              amount: 0,
              original_amount: 0,
              discount_amount: 0,
              discount_id: null,
              discount_code: null,
              currency,
              reference_code: referenceCode,
              idempotency_key: idempotencyKey || null,
              provider_order_id: referenceCode,
              checkout_url: null,
              qr_code_url: null,
              bank_info: { mode: 'free_checkout' },
              description,
              expires_at: expiresAt,
              paid_at: now,
            },
            { transaction },
          );

          await PaymentTransaction.create(
            {
              payment_id: paymentId,
              transaction_type: 'charge',
              provider,
              amount: 0,
              currency,
              status: 'Succeeded',
              raw_payload: { referenceCode, mode: 'free_checkout' },
            },
            { transaction },
          );

          const plainPay = toPlain(payModel);
          if (subscriptionId) {
            await this._activateSubscription(transaction, plainPay, now);
          }
          return plainPay;
        });

        logSecurityEvent('payment_created', {
          paymentId: freePayment.id,
          userId,
          provider,
          amount: 0,
          currency,
          referenceCode,
          mode: 'free_checkout',
        });

        this._notifyPaymentOutcome(freePayment).catch((err) => {
          console.error('[PaymentService] Failed to send payment email:', err?.message || err);
        });

        return freePayment;
      }

      const providerImpl = getPaymentProvider(provider);
      const providerResult = await providerImpl.createPayment({
        paymentId,
        referenceCode,
        amount: numericAmount,
        currency,
        description,
      });

      const inserted = await withOrmTransaction(async (transaction) => {
        const payModel = await Payment.create(
          {
            id: paymentId,
            user_id: userId,
            subscription_id: subscriptionId,
            plan_id: planId,
            billing_interval: billingInterval,
            provider,
            status: 'Pending',
            amount: numericAmount,
            original_amount: numericAmount,
            discount_amount: 0,
            discount_id: null,
            discount_code: null,
            currency,
            reference_code: referenceCode,
            idempotency_key: idempotencyKey || null,
            provider_order_id: providerResult.providerOrderId || referenceCode,
            checkout_url: providerResult.checkoutUrl || null,
            qr_code_url: providerResult.qrCodeUrl || null,
            bank_info: providerResult.bankInfo || {},
            description,
            expires_at: expiresAt,
          },
          { transaction },
        );

        await PaymentTransaction.create(
          {
            payment_id: paymentId,
            transaction_type: 'charge',
            provider,
            amount: numericAmount,
            currency,
            status: 'Pending',
            raw_payload: { referenceCode, expiresAt },
          },
          { transaction },
        );

        return toPlain(payModel);
      });

      logSecurityEvent('payment_created', {
        paymentId: inserted.id,
        userId,
        provider,
        amount: numericAmount,
        currency,
        referenceCode,
      });

      return inserted;
    }

    // With discount code: atomically reserve discount + create payment inside a DB transaction
    const resolvedProductCode =
      productCode ||
      (String(billingInterval || 'monthly').toLowerCase() === 'yearly' ||
      String(billingInterval || 'monthly').toLowerCase() === 'annual'
        ? 'premium_yearly'
        : 'premium_monthly');

    const { payment: reservedPayment, reservation } = await withOrmTransaction(
      async (transaction) => {
        const res = await this.discountService.reserveDiscountForCheckout({
          code: cleanDiscountCode,
          userId,
          productCode: resolvedProductCode,
          originalAmount: numericAmount,
          currency,
          paymentId: null,
          subscriptionId,
          reservationExpiresAt: expiresAt,
          transaction,
        });

        const isFreeCheckout = res.finalAmount <= 0;
        const now = new Date();

        const payModel = await Payment.create(
          {
            id: paymentId,
            user_id: userId,
            subscription_id: subscriptionId,
            plan_id: planId,
            billing_interval: billingInterval,
            provider,
            status: isFreeCheckout ? 'Succeeded' : 'Pending',
            amount: res.finalAmount,
            original_amount: res.originalAmount,
            discount_amount: res.discountAmount,
            discount_id: res.discount.id,
            discount_code: res.discount.code,
            currency,
            reference_code: referenceCode,
            idempotency_key: idempotencyKey || null,
            provider_order_id: referenceCode,
            checkout_url: null,
            qr_code_url: null,
            bank_info: isFreeCheckout ? { mode: 'full_discount' } : {},
            description,
            expires_at: expiresAt,
            paid_at: isFreeCheckout ? now : null,
          },
          { transaction },
        );

        await this.discountService.attachPaymentToRedemption(
          res.redemption.id,
          paymentId,
          transaction,
        );

        await PaymentTransaction.create(
          {
            payment_id: paymentId,
            transaction_type: 'charge',
            provider,
            amount: res.finalAmount,
            currency,
            status: isFreeCheckout ? 'Succeeded' : 'Pending',
            raw_payload: {
              referenceCode,
              expiresAt,
              discountCode: res.discount.code,
              originalAmount: res.originalAmount,
              discountAmount: res.discountAmount,
              finalAmount: res.finalAmount,
            },
          },
          { transaction },
        );

        const plainPay = toPlain(payModel);
        if (isFreeCheckout) {
          await this.discountService.confirmRedemptionForPayment(paymentId, transaction);
          if (subscriptionId) {
            await this._activateSubscription(transaction, plainPay, now);
          }
        }

        return { payment: plainPay, reservation: res };
      },
    );

    if (reservedPayment.status === 'Succeeded') {
      logSecurityEvent('payment_created', {
        paymentId: reservedPayment.id,
        userId,
        provider,
        amount: 0,
        originalAmount: reservation.originalAmount,
        discountAmount: reservation.discountAmount,
        discountCode: reservation.discount.code,
        currency,
        referenceCode,
      });
      this._notifyPaymentOutcome(reservedPayment).catch((err) => {
        console.error('[PaymentService] Failed to send payment email:', err?.message || err);
      });
      return reservedPayment;
    }

    // Call external payment gateway outside the DB lock with the server-calculated finalAmount
    try {
      const providerImpl = getPaymentProvider(provider);
      const providerResult = await providerImpl.createPayment({
        paymentId,
        referenceCode,
        amount: reservation.finalAmount,
        currency,
        description,
      });

      await Payment.update(
        {
          provider_order_id: providerResult.providerOrderId || referenceCode,
          checkout_url: providerResult.checkoutUrl || null,
          qr_code_url: providerResult.qrCodeUrl || null,
          bank_info: providerResult.bankInfo || {},
          updated_at: new Date(),
        },
        { where: { id: paymentId } },
      );

      const finalPayment = {
        ...reservedPayment,
        provider_order_id: providerResult.providerOrderId || referenceCode,
        checkout_url: providerResult.checkoutUrl || null,
        qr_code_url: providerResult.qrCodeUrl || null,
        bank_info: providerResult.bankInfo || {},
      };

      logSecurityEvent('payment_created', {
        paymentId: finalPayment.id,
        userId,
        provider,
        amount: reservation.finalAmount,
        originalAmount: reservation.originalAmount,
        discountAmount: reservation.discountAmount,
        discountCode: reservation.discount.code,
        currency,
        referenceCode,
      });

      return finalPayment;
    } catch (providerErr) {
      await withOrmTransaction(async (transaction) => {
        await Payment.update(
          {
            status: 'Failed',
            failure_reason: providerErr?.message || 'Payment provider initialization failed',
            updated_at: new Date(),
          },
          { where: { id: paymentId }, transaction },
        );
        await this.discountService.releaseRedemptionForPayment(
          paymentId,
          providerErr?.message || 'Provider creation failed',
          transaction,
          'released',
        );
      }).catch(() => {});
      throw providerErr;
    }
  }

  async getPaymentById(paymentId, actor) {
    if (!isUuid(paymentId)) {
      throw new NotFoundException('Payment not found');
    }
    const payModel = await Payment.findByPk(paymentId, {
      include: [
        { model: SubscriptionPlan, as: 'plan', attributes: ['name', 'code'] },
      ],
    });
    if (!payModel) {
      throw new NotFoundException('Payment not found');
    }
    const raw = toPlain(payModel);
    const payment = {
      ...raw,
      plan_name: raw.plan?.name || raw.plan_name || null,
      plan_code: raw.plan?.code || raw.plan_code || null,
    };

    if (actor.role !== 'admin' && payment.user_id !== actor.userId) {
      throw new ForbiddenException('You do not have access to this payment');
    }

    if (
      payment.status === 'Pending' &&
      new Date(payment.expires_at).getTime() <= Date.now()
    ) {
      const [updatedCount] = await Payment.update(
        { status: 'Expired', updated_at: new Date() },
        { where: { id: paymentId, status: 'Pending' } },
      );
      if (updatedCount > 0) {
        await this.discountService
          .releaseRedemptionForPayment(paymentId, 'Payment expired', undefined, 'expired')
          .catch(() => {});
        return { ...payment, status: 'Expired' };
      }
    }

    return payment;
  }

  async getPaymentHistory(
    userId,
    { page = 1, pageSize = 20, status = null, provider = null, sort = 'desc' } = {},
  ) {
    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 20, 1), 100);
    const dir = String(sort).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const where = {};
    if (userId) where.user_id = userId;
    if (status) where.status = status;
    if (provider) where.provider = provider;

    const { count, rows } = await Payment.findAndCountAll({
      where,
      include: [
        { model: SubscriptionPlan, as: 'plan', attributes: ['name', 'code'] },
        { model: User, as: 'user', attributes: ['username', 'email'] },
      ],
      order: [['created_at', dir]],
      limit: ps,
      offset: (p - 1) * ps,
    });

    return {
      items: rows.map((r) => {
        const plain = toPlain(r);
        return {
          ...plain,
          plan_name: plain.plan?.name || plain.plan_name || null,
          plan_code: plain.plan?.code || plain.plan_code || null,
          username: plain.user?.username || plain.username || null,
          email: plain.user?.email || plain.email || null,
        };
      }),
      total: Number(count || 0),
      page: p,
      pageSize: ps,
    };
  }

  async handleMomoCallback(payload) {
    const provider = getPaymentProvider('momo');
    const sigCheck = provider.verifyCallback(payload);
    const eventId = `momo:${payload?.orderId || 'unknown'}:${payload?.transId || payload?.requestId || 'none'}`;

    if (!sigCheck.valid) {
      logSecurityEvent(
        'payment_webhook_invalid_signature',
        { provider: 'momo', eventId, reason: sigCheck.reason },
        'high',
      );
      throw new BadRequestException(sigCheck.reason || 'Invalid signature');
    }

    const succeeded = Number(payload.resultCode) === 0;
    const mappedStatus = succeeded
      ? 'Succeeded'
      : Number(payload.resultCode) === 1006
        ? 'Cancelled'
        : 'Failed';

    return this._processVerifiedCallback({
      provider: 'momo',
      eventId,
      referenceCode: payload.orderId,
      providerTransId: String(payload.transId || ''),
      amount: Number(payload.amount),
      currency: payload.currency || 'VND',
      status: mappedStatus,
      failureReason: succeeded ? null : payload.message || `MoMo resultCode ${payload.resultCode}`,
      rawPayload: payload,
    });
  }

  /**
   * Handle SePay Webhook (POST /api/payments/webhook/sepay).
   * Follows .agents/skills/sepay/references/webhook.md & integration-design.md:
   * - Authenticates via HMAC-SHA256 (X-SePay-Signature + X-SePay-Timestamp over rawBody)
   *   or API Key (Authorization: Apikey <SEPAY_WEBHOOK_SECRET>). Fails closed on empty secret -> 401.
   * - Deduplicates on SePay payload `id` (`sepay:<id>`), repeating the stored verdict on replays.
   * - Matches ONLY on `payload.code` (case-insensitive) — never regex-parses `content`.
   * - Verifies `transferType === 'in'`, expected receiving account (if configured), exact integer VND
   *   amount, non-expired status, and unique provider transaction ID.
   * - Uses conditional atomic update (`WHERE id = ? AND status = 'Pending' AND amount = ?`).
   * - Replies 200 `{ success: true }` ONLY when this transfer moved the order to Succeeded;
   *   replies 200 `{ success: false }` for unmatched / wrong-amount / expired / second-payment transfers
   *   so my.sepay.vn labels them "Thất bại" for review without retrying.
   */
  async handleSepayWebhook(payload, { headers = {}, rawBody = null } = {}) {
    const provider = getPaymentProvider('sepay');
    const authCheck = provider.verifyCallback({ headers, rawBody });

    if (!authCheck.valid) {
      logSecurityEvent(
        'payment_webhook_invalid_signature',
        { provider: 'sepay', reason: authCheck.reason },
        'high',
      );
      throw new UnauthorizedException(authCheck.reason || 'Unauthorized SePay webhook');
    }

    if (!payload || typeof payload !== 'object') {
      throw new BadRequestException('Invalid SePay webhook payload');
    }

    const sepayId =
      payload.id !== undefined && payload.id !== null && String(payload.id).trim() !== ''
        ? String(payload.id).trim()
        : null;
    if (!sepayId) {
      throw new BadRequestException('Missing SePay transaction id');
    }

    const eventId = `sepay:${sepayId}`;
    const bankRef =
      typeof payload.referenceCode === 'string' && payload.referenceCode.trim()
        ? payload.referenceCode.trim()
        : null;
    const transferType = String(payload.transferType || '').trim().toLowerCase();
    const rawCode = typeof payload.code === 'string' && payload.code.trim() ? payload.code.trim().toUpperCase() : null;
    const transferAmount = Number(payload.transferAmount);
    const maskedAccount = maskAccountNumber(payload.accountNumber);

    // Parse Vietnam time (UTC+7) transactionDate: "YYYY-MM-DD HH:mm:ss"
    let paidAt = null;
    if (typeof payload.transactionDate === 'string' && payload.transactionDate.trim()) {
      const rawDate = payload.transactionDate.trim();
      paidAt = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(rawDate)
        ? `${rawDate.replace(' ', 'T')}+07:00`
        : rawDate;
    }
    const effectivePaidAt = parseOptionalTimestamp(paidAt) ? new Date(parseOptionalTimestamp(paidAt)) : new Date();

    const cfg = provider.getConfig();
    const expectedAccount = cfg.accountNumber ? cfg.accountNumber.replace(/\s+/g, '') : '';
    const incomingAccount = String(payload.accountNumber || '').replace(/\s+/g, '');

    const result = await withOrmTransaction(async (transaction) => {
      // 1. Idempotency check on SePay event id — repeat exact stored verdict on replay
      const existingEvent = await PaymentWebhookEvent.findOne({
        where: { event_id: eventId },
        transaction,
      });
      if (existingEvent) {
        const plainEvt = toPlain(existingEvent);
        const storedVerdict = Boolean(plainEvt?.payload?.__verdict);
        return {
          success: storedVerdict,
          duplicate: true,
          status: storedVerdict ? 'already_processed_paid' : 'already_processed_unmatched',
        };
      }

      const recordUnmatched = async (reason, paymentId = null) => {
        const auditPayload = {
          ...payload,
          __verdict: false,
          __status: 'unmatched',
          __reason: reason,
          __bankReferenceCode: bankRef,
        };
        try {
          await PaymentWebhookEvent.create(
            {
              provider: 'sepay',
              event_id: eventId,
              payment_id: paymentId,
              signature_valid: true,
              payload: auditPayload,
            },
            { transaction },
          );
        } catch (err) {
          if (err?.name === 'SequelizeUniqueConstraintError') {
            return { success: false, duplicate: true, status: 'already_processed_unmatched' };
          }
          throw err;
        }
        logSecurityEvent(
          'payment_webhook_unmatched',
          {
            provider: 'sepay',
            eventId,
            paymentId,
            code: rawCode,
            amount: Number.isFinite(transferAmount) ? Math.round(transferAmount) : null,
            account: maskedAccount,
            reason,
          },
          'warn',
        );
        return { success: false, duplicate: false, status: 'unmatched', reason };
      };

      // 2. Validate transfer direction, receiving account, payment code, and positive integer amount
      if (transferType !== 'in') {
        return recordUnmatched('non_incoming_transfer');
      }
      if (expectedAccount && incomingAccount && incomingAccount !== expectedAccount) {
        return recordUnmatched('unexpected_receiving_account');
      }
      if (!rawCode) {
        return recordUnmatched('missing_payment_code');
      }
      if (!Number.isFinite(transferAmount) || transferAmount <= 0) {
        return recordUnmatched('invalid_transfer_amount');
      }

      // 3. Look up order by code (case-insensitive) inside transaction with row lock
      const paymentModel = await Payment.findOne({
        where: { reference_code: { [Op.iLike]: rawCode } },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!paymentModel) {
        return recordUnmatched('unknown_payment_reference');
      }
      const payment = toPlain(paymentModel);

      // 4. Already paid (second transfer for a paid order) -> store unmatched, reply success: false
      if (payment.status === 'Succeeded') {
        return recordUnmatched('order_already_paid', payment.id);
      }

      // 5. Expired or cancelled order -> follow recommended policy (store unmatched, reply success: false)
      const isExpiredByTime =
        payment.status === 'Pending' &&
        payment.expires_at &&
        new Date(payment.expires_at).getTime() <= effectivePaidAt.getTime();
      if (payment.status === 'Expired' || payment.status === 'Cancelled' || isExpiredByTime) {
        if (isExpiredByTime) {
          await Payment.update(
            { status: 'Expired', updated_at: new Date() },
            { where: { id: payment.id, status: 'Pending' }, transaction },
          );
          if (payment.discount_id) {
            await this.discountService.releaseRedemptionForPayment(
              payment.id,
              'Payment expired',
              transaction,
              'expired',
            );
          }
        }
        return recordUnmatched('payment_expired_or_cancelled', payment.id);
      }

      // 6. Exact integer VND amount check
      const expectedAmount = Math.round(Number(payment.amount));
      const receivedAmount = Math.round(transferAmount);
      if (expectedAmount !== receivedAmount) {
        return recordUnmatched('amount_mismatch', payment.id);
      }

      // 7. Dedupe provider transaction ID across orders
      const providerTransId = `SEPAY-${sepayId}`;
      const existingTrans = await Payment.findOne({
        where: {
          provider: 'sepay',
          provider_trans_id: providerTransId,
          id: { [Op.ne]: payment.id },
        },
        attributes: ['id'],
        transaction,
      });
      if (existingTrans) {
        return recordUnmatched('duplicate_provider_trans_id', payment.id);
      }

      // 8. Conditional atomic transition: only the writer that moves Pending -> Succeeded runs fulfilment
      const now = new Date();
      const [affectedRows] = await Payment.update(
        {
          status: 'Succeeded',
          provider_trans_id: providerTransId,
          paid_at: effectivePaidAt,
          updated_at: now,
        },
        {
          where: {
            id: payment.id,
            status: 'Pending',
            amount: payment.amount,
          },
          transaction,
        },
      );

      if (!affectedRows) {
        return recordUnmatched('concurrent_state_transition', payment.id);
      }

      // 9. Store verified event with verdict = true
      try {
        await PaymentWebhookEvent.create(
          {
            provider: 'sepay',
            event_id: eventId,
            payment_id: payment.id,
            signature_valid: true,
            payload: {
              ...payload,
              __verdict: true,
              __status: 'processed',
              __bankReferenceCode: bankRef,
            },
          },
          { transaction },
        );
      } catch (err) {
        if (err?.name === 'SequelizeUniqueConstraintError') {
          return { success: true, duplicate: true, status: 'already_processed_paid' };
        }
        throw err;
      }

      const updatedPayment = {
        ...payment,
        status: 'Succeeded',
        provider_trans_id: providerTransId,
        paid_at: effectivePaidAt,
        updated_at: now,
      };

      await PaymentTransaction.create(
        {
          payment_id: payment.id,
          transaction_type: 'callback',
          provider: 'sepay',
          provider_trans_id: providerTransId,
          amount: receivedAmount,
          currency: 'VND',
          status: 'Succeeded',
          raw_payload: {
            sepayId,
            bankReferenceCode: bankRef,
            gateway: payload.gateway || null,
            account: maskedAccount,
            transactionDate: payload.transactionDate || null,
          },
          created_at: effectivePaidAt,
        },
        { transaction },
      );

      if (payment.discount_id) {
        await this.discountService.confirmRedemptionForPayment(payment.id, transaction);
      }

      let activatedSubscription = null;
      if (payment.subscription_id) {
        activatedSubscription = await this._activateSubscription(
          transaction,
          updatedPayment,
          paidAt,
        );
      }

      logSecurityEvent('payment_confirmed', {
        provider: 'sepay',
        eventId,
        paymentId: payment.id,
        code: rawCode,
        amount: receivedAmount,
        account: maskedAccount,
      });

      return {
        success: true,
        duplicate: false,
        status: 'Succeeded',
        payment: updatedPayment,
        subscription: activatedSubscription,
      };
    });

    // Side-effect email runs asynchronously outside the transaction
    if (result.success && !result.duplicate && result.payment) {
      this._notifyPaymentOutcome(result.payment).catch((err) => {
        console.error('[PaymentService] Failed to send payment email:', err?.message || err);
      });
    }

    return result;
  }

  async reconcilePayment(paymentId, adminActor, { providerTransId = null, note = '', paidAt = null } = {}) {
    if (!isUuid(paymentId)) {
      throw new NotFoundException('Payment not found');
    }
    const existing = await Payment.findByPk(paymentId);
    const payment = toPlain(existing);
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    if (payment.status === 'Succeeded') {
      return { status: 'already_succeeded', payment };
    }
    if (!['Pending', 'Processing', 'Expired'].includes(payment.status)) {
      throw new BadRequestException(
        `Cannot reconcile payment in status "${payment.status}"`,
      );
    }

    const eventId = `manual-reconcile:${payment.id}:${providerTransId || Date.now()}`;
    const result = await this._processVerifiedCallback({
      provider: payment.provider,
      eventId,
      referenceCode: payment.reference_code,
      providerTransId: providerTransId || `MANUAL-${Date.now()}`,
      amount: Number(payment.amount),
      currency: payment.currency,
      status: 'Succeeded',
      failureReason: null,
      rawPayload: { reconciledBy: adminActor.userId, note },
      transactionType: 'reconciliation',
      createdBy: adminActor.userId,
      paidAt,
    });

    logSecurityEvent('admin_payment_reconciled', {
      actorId: adminActor.userId,
      paymentId: payment.id,
      amount: Number(payment.amount),
    });

    return result;
  }

  async refundPayment(paymentId, adminActor, { amount = null, reason = '' } = {}) {
    if (!isUuid(paymentId)) {
      throw new NotFoundException('Payment not found');
    }

    const outcome = await withOrmTransaction(async (transaction) => {
      const paymentModel = await Payment.findByPk(paymentId, {
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!paymentModel) {
        throw new NotFoundException('Payment not found');
      }
      const payment = toPlain(paymentModel);
      if (!['Succeeded', 'PartiallyRefunded'].includes(payment.status)) {
        throw new BadRequestException(
          `Payment in status "${payment.status}" is not eligible for refund`,
        );
      }

      const totalPaid = Number(payment.amount);
      const alreadyRefunded = Number(payment.refunded_amount || 0);
      const refundable = totalPaid - alreadyRefunded;
      const refundAmt = amount !== null && amount !== undefined ? Number(amount) : refundable;

      if (!Number.isFinite(refundAmt) || refundAmt <= 0 || refundAmt > refundable) {
        throw new BadRequestException(
          `Refund amount must be between 1 and ${refundable} ${payment.currency}`,
        );
      }

      const nextRefunded = alreadyRefunded + refundAmt;
      const nextStatus = nextRefunded >= totalPaid ? 'Refunded' : 'PartiallyRefunded';
      const now = new Date();

      const updatedPay = await paymentModel.update(
        { refunded_amount: nextRefunded, status: nextStatus, updated_at: now },
        { transaction },
      );

      await PaymentTransaction.create(
        {
          payment_id: paymentId,
          transaction_type: 'refund',
          provider: payment.provider,
          amount: refundAmt,
          currency: payment.currency,
          status: nextStatus,
          raw_payload: { reason },
          created_by: adminActor.userId,
        },
        { transaction },
      );

      if (nextStatus === 'Refunded' && payment.subscription_id) {
        await UserSubscription.update(
          {
            status: 'Suspended',
            suspended_at: now,
            suspension_reason: reason || 'Payment refunded',
            auto_renew: false,
            updated_at: now,
          },
          { where: { id: payment.subscription_id }, transaction },
        );
        await SubscriptionHistory.create(
          {
            subscription_id: payment.subscription_id,
            user_id: payment.user_id,
            plan_id: payment.plan_id,
            event_type: 'suspended',
            previous_status: 'Active',
            new_status: 'Suspended',
            metadata: { paymentId, reason: reason || 'Payment refunded' },
          },
          { transaction },
        );
        await User.update(
          { is_premium: false, updated_at: now },
          { where: { id: payment.user_id }, transaction },
        );
      }

      return toPlain(updatedPay);
    });

    logSecurityEvent('admin_payment_refunded', {
      actorId: adminActor.userId,
      paymentId,
      status: outcome.status,
      refundedAmount: Number(outcome.refunded_amount),
    });

    return outcome;
  }

  async _processVerifiedCallback({
    provider,
    eventId,
    referenceCode,
    providerTransId,
    amount,
    currency,
    status,
    failureReason,
    rawPayload,
    transactionType = 'callback',
    createdBy = null,
    paidAt = null,
  }) {
    const result = await withOrmTransaction(async (transaction) => {
      const dupCheck = await PaymentWebhookEvent.findOne({
        where: { event_id: eventId },
        attributes: ['id'],
        transaction,
      });
      if (dupCheck) {
        return { duplicate: true, status: 'already_processed' };
      }

      const paymentModel = await Payment.findOne({
        where: { reference_code: referenceCode },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!paymentModel) {
        logSecurityEvent(
          'payment_webhook_unknown_reference',
          { provider, eventId, referenceCode },
          'medium',
        );
        throw new NotFoundException(`Payment reference "${referenceCode}" not found`);
      }
      const payment = toPlain(paymentModel);

      if (payment.status === 'Succeeded') {
        await PaymentWebhookEvent.create(
          {
            provider,
            event_id: eventId,
            payment_id: payment.id,
            signature_valid: true,
            payload: rawPayload || {},
          },
          { transaction },
        ).catch(() => {});
        return { duplicate: true, status: 'already_succeeded', payment };
      }

      if (transactionType !== 'reconciliation') {
        const isExpiredByTime =
          payment.status === 'Pending' &&
          payment.expires_at &&
          new Date(payment.expires_at).getTime() <= Date.now();
        if (payment.status === 'Expired' || payment.status === 'Cancelled' || isExpiredByTime) {
          if (isExpiredByTime) {
            await paymentModel.update({ status: 'Expired', updated_at: new Date() }, { transaction });
            if (payment.discount_id) {
              await this.discountService.releaseRedemptionForPayment(
                payment.id,
                'Payment expired',
                transaction,
                'expired',
              );
            }
          }
          logSecurityEvent(
            'payment_webhook_expired_payment',
            { provider, eventId, paymentId: payment.id, status: payment.status },
            'high',
          );
          throw new BadRequestException(
            'Payment has expired or been cancelled and cannot be confirmed automatically',
          );
        }
      }

      if (
        Math.round(Number(payment.amount)) !== Math.round(Number(amount)) ||
        String(payment.currency).toUpperCase() !== String(currency || 'VND').toUpperCase()
      ) {
        logSecurityEvent(
          'payment_amount_mismatch',
          {
            paymentId: payment.id,
            expectedAmount: Number(payment.amount),
            receivedAmount: amount,
            expectedCurrency: payment.currency,
            receivedCurrency: currency,
          },
          'high',
        );
        throw new BadRequestException('Payment amount or currency mismatch');
      }

      if (providerTransId && status === 'Succeeded') {
        const existingTrans = await Payment.findOne({
          where: {
            provider,
            provider_trans_id: providerTransId,
            id: { [Op.ne]: payment.id },
          },
          attributes: ['id'],
          transaction,
        });
        if (existingTrans) {
          logSecurityEvent(
            'payment_duplicate_provider_trans_id',
            { provider, eventId, paymentId: payment.id, existingPaymentId: existingTrans.id },
            'high',
          );
          throw new BadRequestException('Provider transaction ID has already been processed');
        }
      }

      try {
        await PaymentWebhookEvent.create(
          {
            provider,
            event_id: eventId,
            payment_id: payment.id,
            signature_valid: true,
            payload: rawPayload || {},
          },
          { transaction },
        );
      } catch (err) {
        if (err?.name === 'SequelizeUniqueConstraintError') {
          return { duplicate: true, status: 'already_processed', payment };
        }
        throw err;
      }

      const resolvedPaidAt = parseOptionalTimestamp(paidAt);
      const effectivePaidAt = resolvedPaidAt ? new Date(resolvedPaidAt) : new Date();
      const now = new Date();

      const updateFields = {
        status,
        provider_trans_id: providerTransId || payment.provider_trans_id || null,
        failure_reason: failureReason,
        updated_at: now,
      };
      if (status === 'Succeeded') {
        updateFields.paid_at = effectivePaidAt;
        if (resolvedPaidAt && payment.created_at && new Date(resolvedPaidAt) < new Date(payment.created_at)) {
          updateFields.created_at = new Date(resolvedPaidAt);
        }
      }

      const updatedPayModel = await paymentModel.update(updateFields, { transaction });
      const updatedPayment = toPlain(updatedPayModel);

      await PaymentTransaction.create(
        {
          payment_id: payment.id,
          transaction_type: transactionType,
          provider,
          provider_trans_id: providerTransId || null,
          amount,
          currency,
          status,
          raw_payload: rawPayload || {},
          created_by: createdBy,
          created_at: effectivePaidAt,
        },
        { transaction },
      );

      let activatedSubscription = null;
      if (status === 'Succeeded') {
        if (payment.discount_id) {
          await this.discountService.confirmRedemptionForPayment(payment.id, transaction);
        }
        if (payment.subscription_id) {
          activatedSubscription = await this._activateSubscription(
            transaction,
            updatedPayment,
            resolvedPaidAt,
          );
        }
      } else {
        if (payment.discount_id) {
          await this.discountService.releaseRedemptionForPayment(
            payment.id,
            failureReason || `Payment ${status}`,
            transaction,
            status === 'Expired' ? 'expired' : 'released',
          );
        }
        if (payment.subscription_id) {
          await UserSubscription.update(
            { status: 'Expired', updated_at: now },
            { where: { id: payment.subscription_id, status: 'Pending' }, transaction },
          );
        }
      }

      return {
        duplicate: false,
        status: updatedPayment.status,
        payment: updatedPayment,
        subscription: activatedSubscription,
      };
    });

    if (!result.duplicate && result.payment) {
      this._notifyPaymentOutcome(result.payment).catch((err) => {
        console.error('[PaymentService] Failed to send payment email:', err?.message || err);
      });
    }

    return result;
  }

  async _activateSubscription(transaction, payment, activatedAt = null) {
    const now = activatedAt instanceof Date ? activatedAt : activatedAt ? new Date(activatedAt) : new Date();

    await UserSubscription.update(
      { status: 'Expired', auto_renew: false, updated_at: new Date() },
      {
        where: {
          user_id: payment.user_id,
          status: 'Active',
          id: { [Op.ne]: payment.subscription_id },
        },
        transaction,
      },
    );

    const subModel = await UserSubscription.findByPk(payment.subscription_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!subModel) return null;
    const sub = toPlain(subModel);

    const baseStart =
      sub.status === 'Active' && sub.end_date && new Date(sub.end_date) > now
        ? new Date(sub.end_date)
        : now;
    const endDate = computePeriodEnd(baseStart, payment.billing_interval);

    const patch = {
      status: 'Active',
      plan_id: payment.plan_id || sub.plan_id,
      billing_interval: payment.billing_interval,
      amount: payment.amount,
      auto_renew: true,
      start_date: sub.start_date || now,
      end_date: endDate,
      next_billing_date: endDate,
      cancelled_at: null,
      updated_at: new Date(),
    };
    if (activatedAt && sub.created_at && new Date(activatedAt) < new Date(sub.created_at)) {
      patch.created_at = new Date(activatedAt);
    }

    const updatedSubModel = await subModel.update(patch, { transaction });

    await SubscriptionHistory.create(
      {
        subscription_id: payment.subscription_id,
        user_id: payment.user_id,
        plan_id: payment.plan_id,
        event_type: 'activated',
        previous_status: sub.status,
        new_status: 'Active',
        metadata: { paymentId: payment.id, endDate },
        created_at: now,
      },
      { transaction },
    );

    await User.update(
      { is_premium: true, updated_at: new Date() },
      { where: { id: payment.user_id }, transaction },
    );

    return toPlain(updatedSubModel);
  }

  async _notifyPaymentOutcome(payment) {
    const user = await User.findByPk(payment.user_id, {
      attributes: ['email', 'username'],
    });
    if (!user?.email) return;

    const subject =
      payment.status === 'Succeeded'
        ? 'Payment Confirmed — Resonance Premium Activated'
        : `Payment ${payment.status} — Resonance`;
    const html =
      payment.status === 'Succeeded'
        ? `<p>Your payment of <strong>${Number(payment.amount).toLocaleString('vi-VN')} ${payment.currency}</strong> (Ref: <code>${payment.reference_code}</code>) was confirmed. Your Premium subscription is now active.</p>`
        : `<p>Your payment (Ref: <code>${payment.reference_code}</code>) ended with status <strong>${payment.status}</strong>. ${payment.failure_reason || ''}</p>`;

    await sendEmail({ to: user.email, subject, html });
  }
}
