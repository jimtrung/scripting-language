import crypto from 'crypto';

function hmacSha256Hex(secret, data) {
  return crypto.createHmac('sha256', String(secret)).update(String(data), 'utf8').digest('hex');
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a.trim().toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.trim().toLowerCase(), 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Abstract payment provider contract.
 */
export class PaymentProvider {
  get name() {
    throw new Error('PaymentProvider.name must be implemented');
  }

  async createPayment(_params) {
    throw new Error('createPayment must be implemented');
  }

  verifyCallback(_payload, _signatureHeader) {
    throw new Error('verifyCallback must be implemented');
  }
}

/**
 * MoMo v2 Gateway Payment Provider (HMAC-SHA256 signing & IPN verification).
 */
export class MomoPaymentProvider extends PaymentProvider {
  get name() {
    return 'momo';
  }

  _getConfig() {
    return {
      partnerCode: (process.env.MOMO_PARTNER_CODE || '').trim(),
      accessKey: (process.env.MOMO_ACCESS_KEY || '').trim(),
      secretKey: (process.env.MOMO_SECRET_KEY || '').trim(),
      endpoint:
        process.env.MOMO_ENDPOINT ||
        'https://test-payment.momo.vn/v2/gateway/api/create',
      redirectUrl:
        process.env.MOMO_REDIRECT_URL ||
        `${process.env.FRONTEND_URL || 'http://localhost:5173'}/premium/checkout`,
      ipnUrl:
        process.env.MOMO_IPN_URL ||
        `${process.env.APP_BASE_URL || 'http://localhost:3000'}/api/payments/momo/callback`,
    };
  }

  buildCreateSignature(params, secretKey) {
    const rawSignature = [
      `accessKey=${params.accessKey}`,
      `amount=${params.amount}`,
      `extraData=${params.extraData}`,
      `ipnUrl=${params.ipnUrl}`,
      `orderId=${params.orderId}`,
      `orderInfo=${params.orderInfo}`,
      `partnerCode=${params.partnerCode}`,
      `redirectUrl=${params.redirectUrl}`,
      `requestId=${params.requestId}`,
      `requestType=${params.requestType}`,
    ].join('&');
    return hmacSha256Hex(secretKey, rawSignature);
  }

  buildCallbackSignature(payload, accessKey, secretKey) {
    const rawSignature = [
      `accessKey=${accessKey}`,
      `amount=${payload.amount ?? ''}`,
      `extraData=${payload.extraData ?? ''}`,
      `message=${payload.message ?? ''}`,
      `orderId=${payload.orderId ?? ''}`,
      `orderInfo=${payload.orderInfo ?? ''}`,
      `orderType=${payload.orderType ?? ''}`,
      `partnerCode=${payload.partnerCode ?? ''}`,
      `payType=${payload.payType ?? ''}`,
      `requestId=${payload.requestId ?? ''}`,
      `responseTime=${payload.responseTime ?? ''}`,
      `resultCode=${payload.resultCode ?? ''}`,
      `transId=${payload.transId ?? ''}`,
    ].join('&');
    return hmacSha256Hex(secretKey, rawSignature);
  }

  async createPayment({ referenceCode, amount, description, paymentId }) {
    const cfg = this._getConfig();
    const intAmount = Math.round(Number(amount));
    const requestId = `${referenceCode}-${Date.now()}`;
    const orderId = referenceCode;
    const extraData = Buffer.from(JSON.stringify({ paymentId })).toString('base64');
    const requestType = 'captureWallet';

    // If merchant credentials are configured, call MoMo v2 API
    if (cfg.partnerCode && cfg.accessKey && cfg.secretKey) {
      const redirectUrl = `${cfg.redirectUrl}?paymentId=${encodeURIComponent(paymentId)}`;
      const signature = this.buildCreateSignature(
        {
          accessKey: cfg.accessKey,
          amount: intAmount,
          extraData,
          ipnUrl: cfg.ipnUrl,
          orderId,
          orderInfo: description,
          partnerCode: cfg.partnerCode,
          redirectUrl,
          requestId,
          requestType,
        },
        cfg.secretKey,
      );

      const body = {
        partnerCode: cfg.partnerCode,
        accessKey: cfg.accessKey,
        requestId,
        amount: intAmount,
        orderId,
        orderInfo: description,
        redirectUrl,
        ipnUrl: cfg.ipnUrl,
        extraData,
        requestType,
        lang: 'vi',
        signature,
      };

      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
      const json = await res.json();
      if (!res.ok || (json.resultCode !== undefined && json.resultCode !== 0)) {
        throw new Error(
          `MoMo create payment failed: ${json.message || res.status}`,
        );
      }

      return {
        providerOrderId: orderId,
        checkoutUrl: json.payUrl || null,
        qrCodeUrl: json.qrCodeUrl || null,
        bankInfo: {
          mode: 'momo_live',
          deeplink: json.deeplink || null,
          instructions: 'Scan the MoMo QR code or click Continue to MoMo to complete payment.',
        },
      };
    }

    // Unconfigured merchant sandbox mode: NEVER activates Premium automatically;
    // still requires a valid signed IPN callback or admin reconciliation.
    return {
      providerOrderId: orderId,
      checkoutUrl: null,
      qrCodeUrl: null,
      bankInfo: {
        mode: 'momo_unconfigured',
        instructions:
          'MoMo merchant credentials (MOMO_PARTNER_CODE / MOMO_ACCESS_KEY / MOMO_SECRET_KEY) are not configured on this server. Configure MoMo sandbox credentials or use VietQR bank transfer.',
      },
    };
  }

  verifyCallback(payload) {
    const cfg = this._getConfig();
    if (!cfg.secretKey || !cfg.accessKey) {
      return { valid: false, reason: 'MoMo merchant secret not configured' };
    }
    if (!payload || !payload.signature) {
      return { valid: false, reason: 'Missing MoMo callback signature' };
    }
    const expected = this.buildCallbackSignature(
      payload,
      cfg.accessKey,
      cfg.secretKey,
    );
    const valid = timingSafeHexEqual(expected, payload.signature);
    return { valid, reason: valid ? null : 'Invalid MoMo HMAC-SHA256 signature' };
  }
}

/**
 * VietQR / Bank Transfer Payment Provider.
 * Generates official VietQR image URLs + unique transfer references.
 * Activation ONLY occurs after verified webhook or admin manual reconciliation.
 */
export class BankTransferPaymentProvider extends PaymentProvider {
  get name() {
    return 'bank_transfer';
  }

  _getConfig() {
    return {
      bankBin: (process.env.VIETQR_BANK_BIN || '970422').trim(),
      bankName: (process.env.VIETQR_BANK_NAME || 'MB Bank').trim(),
      accountNo: (process.env.VIETQR_ACCOUNT_NO || '0123456789').trim(),
      accountName: (process.env.VIETQR_ACCOUNT_NAME || 'RESONANCE MUSIC').trim(),
      webhookSecret: (process.env.BANK_WEBHOOK_SECRET || '').trim(),
    };
  }

  async createPayment({ referenceCode, amount }) {
    const cfg = this._getConfig();
    const intAmount = Math.round(Number(amount));
    const qrCodeUrl =
      `https://img.vietqr.io/image/${encodeURIComponent(cfg.bankBin)}-${encodeURIComponent(cfg.accountNo)}-compact2.png` +
      `?amount=${intAmount}&addInfo=${encodeURIComponent(referenceCode)}&accountName=${encodeURIComponent(cfg.accountName)}`;

    return {
      providerOrderId: referenceCode,
      checkoutUrl: null,
      qrCodeUrl,
      bankInfo: {
        bankBin: cfg.bankBin,
        bankName: cfg.bankName,
        accountNo: cfg.accountNo,
        accountName: cfg.accountName,
        transferContent: referenceCode,
        instructions:
          'Transfer the exact VND amount using the exact transfer reference code. Your Premium subscription will activate automatically once verified.',
      },
    };
  }

  buildWebhookSignature(payload, secret) {
    const raw = [
      payload.eventId ?? '',
      payload.referenceCode ?? '',
      payload.amount ?? '',
      payload.currency ?? 'VND',
      payload.status ?? '',
      payload.providerTransId ?? '',
    ].join('|');
    return hmacSha256Hex(secret, raw);
  }

  verifyCallback(payload, signatureHeader) {
    const cfg = this._getConfig();
    if (!cfg.webhookSecret) {
      return { valid: false, reason: 'BANK_WEBHOOK_SECRET not configured' };
    }
    const sig = signatureHeader || payload?.signature;
    if (!sig) {
      return { valid: false, reason: 'Missing bank webhook signature' };
    }
    const expected = this.buildWebhookSignature(payload || {}, cfg.webhookSecret);
    const valid = timingSafeHexEqual(expected, sig);
    return { valid, reason: valid ? null : 'Invalid bank webhook HMAC-SHA256 signature' };
  }
}

const providers = {
  momo: new MomoPaymentProvider(),
  bank_transfer: new BankTransferPaymentProvider(),
};

export function getPaymentProvider(providerName) {
  const provider = providers[String(providerName || '').toLowerCase()];
  if (!provider) {
    throw new Error(`Unsupported payment provider: ${providerName}`);
  }
  return provider;
}
