import crypto from 'crypto';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { query, withTransaction, isUuid } from '../database/pool';
import { parseOptionalTimestamp } from '../database/timestamp';
import { getPaymentProvider } from './payment-provider';
import { logSecurityEvent } from '../security/security-logger';
import { sendEmail } from '../auth/mailer';

const PAYMENT_TTL_MS = {
  vnpay: 15 * 60 * 1000, // 15 minutes
  momo: 15 * 60 * 1000, // 15 minutes
  bank_transfer: 30 * 60 * 1000, // 30 minutes
};

function generateReferenceCode() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RES${ts}${rand}`;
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
export class PaymentService {
  /**
   * Create a new idempotent payment record and invoke the selected payment provider.
   */
  async createPayment({
    userId,
    subscriptionId = null,
    planId = null,
    billingInterval = 'monthly',
    provider = 'vnpay',
    amount,
    currency = 'VND',
    description = 'Resonance Premium Subscription',
    idempotencyKey = null,
  }) {
    if (!isUuid(userId)) {
      throw new BadRequestException('Valid userId is required');
    }
    if (provider !== 'vnpay') {
      throw new BadRequestException('Only "vnpay" payment provider is currently supported');
    }
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new BadRequestException('Payment amount must be greater than 0');
    }

    // Idempotency: return existing payment if client retries with same idempotencyKey
    if (idempotencyKey) {
      const existing = await query(
        'SELECT * FROM payments WHERE idempotency_key = $1 AND user_id = $2',
        [idempotencyKey, userId],
      );
      if (existing.rows[0]) {
        return existing.rows[0];
      }
    }

    const paymentId = crypto.randomUUID();
    const referenceCode = generateReferenceCode();
    const expiresAt = new Date(
      Date.now() + (PAYMENT_TTL_MS[provider] || 15 * 60 * 1000),
    );

    const providerImpl = getPaymentProvider(provider);
    const providerResult = await providerImpl.createPayment({
      paymentId,
      referenceCode,
      amount: numericAmount,
      currency,
      description,
    });

    const inserted = await withTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO payments (
           id, user_id, subscription_id, plan_id, billing_interval,
           provider, status, amount, currency, reference_code, idempotency_key,
           provider_order_id, checkout_url, qr_code_url, bank_info, description, expires_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,'Pending',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         RETURNING *`,
        [
          paymentId,
          userId,
          subscriptionId,
          planId,
          billingInterval,
          provider,
          numericAmount,
          currency,
          referenceCode,
          idempotencyKey || null,
          providerResult.providerOrderId || referenceCode,
          providerResult.checkoutUrl || null,
          providerResult.qrCodeUrl || null,
          JSON.stringify(providerResult.bankInfo || {}),
          description,
          expiresAt,
        ],
      );

      await client.query(
        `INSERT INTO payment_transactions (payment_id, transaction_type, provider, amount, currency, status, raw_payload)
         VALUES ($1, 'charge', $2, $3, $4, 'Pending', $5)`,
        [
          paymentId,
          provider,
          numericAmount,
          currency,
          JSON.stringify({ referenceCode, expiresAt }),
        ],
      );

      return res.rows[0];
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

  async getPaymentById(paymentId, actor) {
    if (!isUuid(paymentId)) {
      throw new NotFoundException('Payment not found');
    }
    const res = await query(
      `SELECT p.*, sp.name AS plan_name, sp.code AS plan_code
       FROM payments p
       LEFT JOIN subscription_plans sp ON sp.id = p.plan_id
       WHERE p.id = $1`,
      [paymentId],
    );
    const payment = res.rows[0];
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    if (actor.role !== 'admin' && payment.user_id !== actor.userId) {
      throw new ForbiddenException('You do not have access to this payment');
    }

    // Auto-mark expired if still Pending past expires_at
    if (
      payment.status === 'Pending' &&
      new Date(payment.expires_at).getTime() <= Date.now()
    ) {
      const expRes = await query(
        `UPDATE payments SET status = 'Expired', updated_at = now()
         WHERE id = $1 AND status = 'Pending'
         RETURNING *`,
        [paymentId],
      );
      if (expRes.rows[0]) {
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

    const where = [];
    const params = [];

    if (userId) {
      params.push(userId);
      where.push(`p.user_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      where.push(`p.status = $${params.length}`);
    }
    if (provider) {
      params.push(provider);
      where.push(`p.provider = $${params.length}`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await query(
      `SELECT COUNT(*)::int AS total FROM payments p ${whereSql}`,
      params,
    );

    params.push(ps, (p - 1) * ps);
    const rowsRes = await query(
      `SELECT p.*, sp.name AS plan_name, sp.code AS plan_code, u.username, u.email
       FROM payments p
       LEFT JOIN subscription_plans sp ON sp.id = p.plan_id
       LEFT JOIN users u ON u.id = p.user_id
       ${whereSql}
       ORDER BY p.created_at ${dir}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    return {
      items: rowsRes.rows,
      total: countRes.rows[0]?.total || 0,
      page: p,
      pageSize: ps,
    };
  }

  /**
   * Handle VNPay IPN callback with HMAC-SHA512 verification, replay protection,
   * amount/currency validation (vnp_Amount is VND * 100), and transactional activation.
   */
  async handleVnpayIpn(params) {
    const provider = getPaymentProvider('vnpay');
    const sigCheck = provider.verifyCallback(params);
    const eventId = `vnpay:${params?.vnp_TxnRef || 'unknown'}:${params?.vnp_TransactionNo || params?.vnp_PayDate || 'none'}`;

    if (!sigCheck.valid) {
      logSecurityEvent(
        'payment_webhook_invalid_signature',
        { provider: 'vnpay', eventId, reason: sigCheck.reason },
        'high',
      );
      throw new BadRequestException(sigCheck.reason || 'Invalid VNPay signature');
    }

    const responseCode = String(params.vnp_ResponseCode || '');
    const transStatus = String(params.vnp_TransactionStatus || responseCode);
    const succeeded = responseCode === '00' && transStatus === '00';
    const mappedStatus = succeeded
      ? 'Succeeded'
      : responseCode === '24'
        ? 'Cancelled'
        : 'Failed';

    const amountVnd = Number(params.vnp_Amount || 0) / 100;

    const outcome = await this._processVerifiedCallback({
      provider: 'vnpay',
      eventId,
      referenceCode: params.vnp_TxnRef,
      providerTransId: String(params.vnp_TransactionNo || ''),
      amount: amountVnd,
      currency: params.vnp_CurrCode || 'VND',
      status: mappedStatus,
      failureReason: succeeded
        ? null
        : `VNPay responseCode=${responseCode}`,
      rawPayload: params,
    });

    return {
      ...outcome,
      RspCode: outcome.duplicate ? '02' : '00',
      Message: outcome.duplicate ? 'Order already confirmed' : 'Confirm Success',
    };
  }

  /**
   * Handle MoMo IPN callback with HMAC-SHA256 verification, replay protection,
   * amount/currency check, and transactional subscription activation.
   */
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
   * Handle signed Bank Transfer / VietQR webhook.
   */
  async handleBankWebhook(payload, signatureHeader) {
    const provider = getPaymentProvider('bank_transfer');
    const sigCheck = provider.verifyCallback(payload, signatureHeader);
    const eventId = `bank:${payload?.eventId || payload?.providerTransId || payload?.referenceCode}`;

    if (!sigCheck.valid) {
      logSecurityEvent(
        'payment_webhook_invalid_signature',
        { provider: 'bank_transfer', eventId, reason: sigCheck.reason },
        'high',
      );
      throw new BadRequestException(sigCheck.reason || 'Invalid signature');
    }

    const status = payload.status === 'Succeeded' ? 'Succeeded' : 'Failed';
    return this._processVerifiedCallback({
      provider: 'bank_transfer',
      eventId,
      referenceCode: payload.referenceCode,
      providerTransId: String(payload.providerTransId || ''),
      amount: Number(payload.amount),
      currency: payload.currency || 'VND',
      status,
      failureReason: status === 'Succeeded' ? null : payload.message || 'Transfer failed',
      rawPayload: payload,
    });
  }

  /**
   * Admin-only secure manual bank transfer reconciliation.
   */
  async reconcileBankTransfer(paymentId, adminActor, { providerTransId = null, note = '', paidAt = null } = {}) {
    if (!isUuid(paymentId)) {
      throw new NotFoundException('Payment not found');
    }
    const existing = await query('SELECT * FROM payments WHERE id = $1', [paymentId]);
    const payment = existing.rows[0];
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

  /**
   * Admin-only full or partial refund.
   */
  async refundPayment(paymentId, adminActor, { amount = null, reason = '' } = {}) {
    if (!isUuid(paymentId)) {
      throw new NotFoundException('Payment not found');
    }

    const outcome = await withTransaction(async (client) => {
      const res = await client.query(
        'SELECT * FROM payments WHERE id = $1 FOR UPDATE',
        [paymentId],
      );
      const payment = res.rows[0];
      if (!payment) {
        throw new NotFoundException('Payment not found');
      }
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

      const updatedPay = await client.query(
        `UPDATE payments
         SET refunded_amount = $2, status = $3, updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [paymentId, nextRefunded, nextStatus],
      );

      await client.query(
        `INSERT INTO payment_transactions (payment_id, transaction_type, provider, amount, currency, status, raw_payload, created_by)
         VALUES ($1, 'refund', $2, $3, $4, $5, $6, $7)`,
        [
          paymentId,
          payment.provider,
          refundAmt,
          payment.currency,
          nextStatus,
          JSON.stringify({ reason }),
          adminActor.userId,
        ],
      );

      // On full refund, suspend associated subscription and revoke is_premium
      if (nextStatus === 'Refunded' && payment.subscription_id) {
        await client.query(
          `UPDATE user_subscriptions
           SET status = 'Suspended', suspended_at = now(), suspension_reason = $2, auto_renew = FALSE, updated_at = now()
           WHERE id = $1`,
          [payment.subscription_id, reason || 'Payment refunded'],
        );
        await client.query(
          `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata)
           VALUES ($1, $2, $3, 'suspended', 'Active', 'Suspended', $4)`,
          [
            payment.subscription_id,
            payment.user_id,
            payment.plan_id,
            JSON.stringify({ paymentId, reason: reason || 'Payment refunded' }),
          ],
        );
        await client.query(
          'UPDATE users SET is_premium = FALSE, updated_at = now() WHERE id = $1',
          [payment.user_id],
        );
      }

      return updatedPay.rows[0];
    });

    logSecurityEvent('admin_payment_refunded', {
      actorId: adminActor.userId,
      paymentId,
      status: outcome.status,
      refundedAmount: Number(outcome.refunded_amount),
    });

    return outcome;
  }

  /**
   * Core idempotent callback processor inside a single PostgreSQL transaction.
   */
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
    const result = await withTransaction(async (client) => {
      // 1. Replay protection via payment_webhook_events
      const dupCheck = await client.query(
        'SELECT id FROM payment_webhook_events WHERE event_id = $1',
        [eventId],
      );
      if (dupCheck.rows[0]) {
        return { duplicate: true, status: 'already_processed' };
      }

      // 2. Lock payment row for update
      const payRes = await client.query(
        'SELECT * FROM payments WHERE reference_code = $1 FOR UPDATE',
        [referenceCode],
      );
      const payment = payRes.rows[0];
      if (!payment) {
        throw new NotFoundException(`Payment reference "${referenceCode}" not found`);
      }

      // 3. Validate amount & currency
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

      // Record webhook event
      await client.query(
        `INSERT INTO payment_webhook_events (provider, event_id, payment_id, signature_valid, payload)
         VALUES ($1, $2, $3, TRUE, $4)`,
        [provider, eventId, payment.id, JSON.stringify(rawPayload || {})],
      );

      // Do not regress an already Succeeded payment
      if (payment.status === 'Succeeded') {
        return { duplicate: true, status: 'already_succeeded', payment };
      }

      const resolvedPaidAt = parseOptionalTimestamp(paidAt);

      const updatedPayRes = await client.query(
        `UPDATE payments
         SET status = $2,
             provider_trans_id = COALESCE($3, provider_trans_id),
             failure_reason = $4,
             paid_at = CASE WHEN $2 = 'Succeeded' THEN COALESCE($5::timestamptz, now()) ELSE paid_at END,
             created_at = CASE WHEN $2 = 'Succeeded' AND $5::timestamptz IS NOT NULL THEN LEAST(created_at, $5::timestamptz) ELSE created_at END,
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [payment.id, status, providerTransId || null, failureReason, resolvedPaidAt],
      );
      const updatedPayment = updatedPayRes.rows[0];

      await client.query(
        `INSERT INTO payment_transactions (payment_id, transaction_type, provider, provider_trans_id, amount, currency, status, raw_payload, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, now()))`,
        [
          payment.id,
          transactionType,
          provider,
          providerTransId || null,
          amount,
          currency,
          status,
          JSON.stringify(rawPayload || {}),
          createdBy,
          resolvedPaidAt,
        ],
      );

      let activatedSubscription = null;
      if (status === 'Succeeded' && payment.subscription_id) {
        activatedSubscription = await this._activateSubscription(client, updatedPayment, resolvedPaidAt);
      } else if (status !== 'Succeeded' && payment.subscription_id) {
        await client.query(
          `UPDATE user_subscriptions
           SET status = CASE WHEN status = 'Pending' THEN 'Expired' ELSE status END,
               updated_at = now()
           WHERE id = $1`,
          [payment.subscription_id],
        );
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

  async _activateSubscription(client, payment, activatedAt = null) {
    // Expire any previous Active subscription for this user to uphold one-active invariant
    await client.query(
      `UPDATE user_subscriptions
       SET status = 'Expired', auto_renew = FALSE, updated_at = now()
       WHERE user_id = $1 AND status = 'Active' AND id <> $2`,
      [payment.user_id, payment.subscription_id],
    );

    const subRes = await client.query(
      'SELECT * FROM user_subscriptions WHERE id = $1 FOR UPDATE',
      [payment.subscription_id],
    );
    const sub = subRes.rows[0];
    if (!sub) return null;

    const now = activatedAt instanceof Date ? activatedAt : new Date();
    const baseStart =
      sub.status === 'Active' && sub.end_date && new Date(sub.end_date) > now
        ? new Date(sub.end_date)
        : now;
    const endDate = computePeriodEnd(baseStart, payment.billing_interval);

    const updatedSub = await client.query(
      `UPDATE user_subscriptions
       SET status = 'Active',
           plan_id = COALESCE($2, plan_id),
           billing_interval = $3,
           amount = $4,
           auto_renew = TRUE,
           start_date = COALESCE(start_date, $5),
           end_date = $6,
           next_billing_date = $6,
           created_at = CASE WHEN $7::timestamptz IS NOT NULL THEN LEAST(created_at, $7::timestamptz) ELSE created_at END,
           cancelled_at = NULL,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        payment.subscription_id,
        payment.plan_id,
        payment.billing_interval,
        payment.amount,
        now,
        endDate,
        activatedAt,
      ],
    );

    await client.query(
      `INSERT INTO subscription_history (subscription_id, user_id, plan_id, event_type, previous_status, new_status, metadata, created_at)
       VALUES ($1, $2, $3, 'activated', $4, 'Active', $5, COALESCE($6::timestamptz, now()))`,
      [
        payment.subscription_id,
        payment.user_id,
        payment.plan_id,
        sub.status,
        JSON.stringify({ paymentId: payment.id, endDate }),
        activatedAt,
      ],
    );

    await client.query(
      'UPDATE users SET is_premium = TRUE, updated_at = now() WHERE id = $1',
      [payment.user_id],
    );

    return updatedSub.rows[0];
  }

  async _notifyPaymentOutcome(payment) {
    const uRes = await query('SELECT email, username FROM users WHERE id = $1', [
      payment.user_id,
    ]);
    const user = uRes.rows[0];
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
