import crypto from 'crypto';

function hmacSha256Hex(secret, data) {
  return crypto.createHmac('sha256', String(secret)).update(String(data), 'utf8').digest('hex');
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a.trim().toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.trim().toLowerCase(), 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

const SEPAY_BANK_NAMES = {
  MB: 'MB Bank',
  MBBANK: 'MB Bank',
  '970422': 'MB Bank',
  VCB: 'Vietcombank',
  VIETCOMBANK: 'Vietcombank',
  '970436': 'Vietcombank',
  TCB: 'Techcombank',
  TECHCOMBANK: 'Techcombank',
  '970407': 'Techcombank',
  ACB: 'ACB',
  '970416': 'ACB',
  BIDV: 'BIDV',
  '970418': 'BIDV',
  ICB: 'VietinBank',
  VTB: 'VietinBank',
  VIETINBANK: 'VietinBank',
  '970415': 'VietinBank',
  TPB: 'TPBank',
  TPBANK: 'TPBank',
  '970423': 'TPBank',
  VPB: 'VPBank',
  VPBANK: 'VPBank',
  '970432': 'VPBank',
  VIB: 'VIB',
  '970441': 'VIB',
  OCB: 'OCB',
  '970448': 'OCB',
};

export function maskAccountNumber(accountNumber) {
  const digits = String(accountNumber || '').replace(/\s+/g, '');
  if (!digits) return null;
  if (digits.length <= 4) return `****${digits}`;
  return `****${digits.slice(-4)}`;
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

  verifyCallback(_payload, _headers) {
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
        throw new Error(`MoMo create payment failed: ${json.message || res.status}`);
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

    return {
      providerOrderId: orderId,
      checkoutUrl: null,
      qrCodeUrl: null,
      bankInfo: {
        mode: 'momo_unconfigured',
        instructions:
          'MoMo merchant credentials (MOMO_PARTNER_CODE / MOMO_ACCESS_KEY / MOMO_SECRET_KEY) are not configured on this server. Configure MoMo credentials or use SePay bank transfer.',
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
    const expected = this.buildCallbackSignature(payload, cfg.accessKey, cfg.secretKey);
    const valid = timingSafeHexEqual(expected, payload.signature);
    return { valid, reason: valid ? null : 'Invalid MoMo HMAC-SHA256 signature' };
  }
}

/**
 * SePay Bank-Transfer Payment Provider (per .agents/skills/sepay).
 *
 * - Dynamic VietQR image URL via `https://vietqr.app/img?acc=...&bank=...&amount=...&des=...&template=compact`
 * - Webhook verification supports:
 *   1. HMAC-SHA256 (recommended): `X-SePay-Signature: sha256=<hex>` + `X-SePay-Timestamp` over `{timestamp}.{rawBody}`
 *      with 5-minute replay protection window.
 *   2. API Key auth: `Authorization: Apikey <SEPAY_WEBHOOK_SECRET>`.
 * - Fails closed whenever `SEPAY_WEBHOOK_SECRET` is empty or missing.
 */
export class SepayPaymentProvider extends PaymentProvider {
  get name() {
    return 'sepay';
  }

  getConfig() {
    const bankCode = (
      process.env.SEPAY_BANK_CODE ||
      process.env.VIETQR_BANK_CODE ||
      'MB'
    ).trim();
    const normalizedCode = bankCode.toUpperCase();
    const bankName = (
      process.env.SEPAY_BANK_NAME ||
      process.env.VIETQR_BANK_NAME ||
      SEPAY_BANK_NAMES[normalizedCode] ||
      bankCode
    ).trim();
    const accountNumber = (
      process.env.SEPAY_ACCOUNT_NUMBER ||
      process.env.VIETQR_ACCOUNT_NUMBER ||
      ''
    ).trim();
    const accountName = (
      process.env.SEPAY_ACCOUNT_NAME ||
      process.env.VIETQR_ACCOUNT_NAME ||
      'RESONANCE MUSIC'
    ).trim();
    const sepayEnvRaw = (process.env.SEPAY_ENV || 'sandbox').trim().toLowerCase();
    const env = sepayEnvRaw === 'production' ? 'production' : 'sandbox';
    const paymentCodePrefix = (process.env.SEPAY_PAYMENT_CODE_PREFIX || 'RES')
      .trim()
      .toUpperCase();

    return {
      env,
      apiBaseUrl:
        env === 'production'
          ? 'https://userapi.sepay.vn/v2'
          : 'https://userapi-sandbox.sepay.vn/v2',
      bankCode,
      bankName,
      accountNumber,
      accountName,
      paymentCodePrefix,
      apiKey: (process.env.SEPAY_API_KEY || '').trim(),
      webhookSecret: (process.env.SEPAY_WEBHOOK_SECRET || '').trim(),
    };
  }

  buildHmacSignature(timestamp, rawBody, secret) {
    const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody ?? '');
    return `sha256=${hmacSha256Hex(secret, `${timestamp}.${bodyStr}`)}`;
  }

  async createPayment({ referenceCode, amount }) {
    const cfg = this.getConfig();
    const intAmount = Math.round(Number(amount));

    if (!cfg.accountNumber) {
      return {
        providerOrderId: referenceCode,
        checkoutUrl: null,
        qrCodeUrl: null,
        bankInfo: {
          mode: 'sepay_unconfigured',
          provider: 'sepay',
          env: cfg.env,
          bankCode: cfg.bankCode,
          bankName: cfg.bankName,
          accountNumber: '',
          accountName: cfg.accountName,
          transferContent: referenceCode,
          instructions:
            'SePay receiving bank account (SEPAY_ACCOUNT_NUMBER / SEPAY_BANK_CODE) is not configured on this server.',
        },
      };
    }

    // VietinBank personal / household accounts require "SEVQR" in `des` for SePay to receive the push.
    // Put SEVQR first, followed by a space and the payment code so bank truncation never cuts the code.
    const isVietinBank = ['ICB', 'VTB', 'VIETINBANK', '970415'].includes(
      cfg.bankCode.toUpperCase(),
    );
    const isCorporateAccount =
      String(process.env.SEPAY_IS_CORPORATE_ACCOUNT || '').trim().toLowerCase() === 'true';
    const transferContent =
      isVietinBank && !isCorporateAccount && !referenceCode.toUpperCase().startsWith('SEVQR')
        ? `SEVQR ${referenceCode}`
        : referenceCode;

    // Official SePay VietQR image URL (https://vietqr.app/img)
    const qrCodeUrl =
      `https://vietqr.app/img?acc=${encodeURIComponent(cfg.accountNumber)}` +
      `&bank=${encodeURIComponent(cfg.bankCode)}` +
      `&amount=${intAmount}` +
      `&des=${encodeURIComponent(transferContent)}` +
      `&template=compact`;

    return {
      providerOrderId: referenceCode,
      checkoutUrl: null,
      qrCodeUrl,
      bankInfo: {
        mode: cfg.env === 'production' ? 'sepay_production' : 'sepay_sandbox',
        provider: 'sepay',
        env: cfg.env,
        bankCode: cfg.bankCode,
        bankName: cfg.bankName,
        accountNo: cfg.accountNumber,
        accountNumber: cfg.accountNumber,
        accountName: cfg.accountName,
        transferContent,
        instructions:
          'Transfer the exact VND amount and keep the exact transfer description unchanged. Your Premium subscription activates automatically once SePay confirms the transfer.',
      },
    };
  }

  /**
   * Verify SePay Webhook request authenticity.
   * Fail closed when SEPAY_WEBHOOK_SECRET is empty.
   * Supports HMAC-SHA256 (`X-SePay-Signature` + `X-SePay-Timestamp` over raw body)
   * and API Key (`Authorization: Apikey <secret>`).
   */
  verifyCallback({ headers = {}, rawBody = null, nowMs = Date.now() } = {}) {
    const cfg = this.getConfig();
    if (!cfg.webhookSecret) {
      return { valid: false, reason: 'SEPAY_WEBHOOK_SECRET not configured' };
    }

    const getHeader = (name) => {
      const target = name.toLowerCase();
      for (const [k, v] of Object.entries(headers || {})) {
        if (k.toLowerCase() === target && typeof v === 'string' && v.trim()) {
          return v.trim();
        }
      }
      return null;
    };

    const sigHeader = getHeader('x-sepay-signature');
    const tsHeader = getHeader('x-sepay-timestamp');

    // 1. Prefer HMAC-SHA256 when signature headers are supplied
    if (sigHeader || tsHeader) {
      if (!sigHeader || !tsHeader) {
        return { valid: false, reason: 'Missing X-SePay-Signature or X-SePay-Timestamp header' };
      }
      const rawTs = Number(tsHeader);
      if (!Number.isFinite(rawTs)) {
        return { valid: false, reason: 'Invalid X-SePay-Timestamp header' };
      }
      const tsMs = rawTs > 1e12 ? rawTs : rawTs * 1000;
      if (Math.abs(nowMs - tsMs) > 5 * 60 * 1000) {
        return { valid: false, reason: 'Stale X-SePay-Timestamp (replay window exceeded)' };
      }
      if (rawBody === null || rawBody === undefined) {
        return { valid: false, reason: 'Missing raw request body for HMAC verification' };
      }
      const expected = this.buildHmacSignature(tsHeader, rawBody, cfg.webhookSecret);
      const valid = timingSafeHexEqual(expected, sigHeader);
      return { valid, reason: valid ? null : 'Invalid SePay HMAC-SHA256 signature' };
    }

    // 2. API Key header (`Authorization: Apikey <secret>`)
    const authHeader = getHeader('authorization');
    if (!authHeader) {
      return { valid: false, reason: 'Missing SePay webhook authentication header' };
    }
    const match = authHeader.match(/^Apikey\s+(.+)$/i);
    if (!match || !match[1]) {
      return { valid: false, reason: 'Invalid Authorization scheme; expected "Apikey <key>"' };
    }
    const valid = timingSafeStringEqual(cfg.webhookSecret, match[1].trim());
    return { valid, reason: valid ? null : 'Invalid SePay webhook API key' };
  }
}

export const SUPPORTED_PAYMENT_PROVIDERS = ['momo', 'sepay'];

const providers = {
  momo: new MomoPaymentProvider(),
  sepay: new SepayPaymentProvider(),
};

export function getPaymentProvider(providerName) {
  const provider = providers[String(providerName || '').trim().toLowerCase()];
  if (!provider) {
    throw new Error(
      `Unsupported payment provider: ${providerName}. Supported providers: momo, sepay.`,
    );
  }
  return provider;
}
