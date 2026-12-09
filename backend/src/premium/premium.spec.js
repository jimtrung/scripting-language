import crypto from 'crypto';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import {
  MomoPaymentProvider,
  BankTransferPaymentProvider,
} from './payment-provider';
import { PaymentService } from './payment.service';
import { EntitlementService } from './entitlement.service';
import { AdminPremiumController } from './admin-premium.controller';
import { StreamController } from '../track/stream.controller';

const mockTxClient = {
  query: jest.fn(),
};

jest.mock('../database/pool', () => ({
  query: jest.fn(),
  withTransaction: jest.fn(async (fn) => fn(mockTxClient)),
  isUuid: (val) =>
    typeof val === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val),
}));

jest.mock('../auth/mailer', () => ({
  sendPremiumNotificationEmail: jest.fn().mockResolvedValue(true),
}));

import { query, withTransaction } from '../database/pool';

describe('Premium Payment Providers (MoMo & VietQR)', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      MOMO_PARTNER_CODE: 'MOMO_TEST',
      MOMO_ACCESS_KEY: 'test_access_key',
      MOMO_SECRET_KEY: 'test_secret_key',
      BANK_WEBHOOK_SECRET: 'bank_webhook_secret_123',
      VIETQR_BANK_BIN: '970422',
      VIETQR_BANK_NAME: 'MB Bank',
      VIETQR_ACCOUNT_NO: '0123456789',
      VIETQR_ACCOUNT_NAME: 'RESONANCE MUSIC',
    };
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('verifies valid MoMo HMAC-SHA256 callback signatures and rejects tampered payloads', () => {
    const provider = new MomoPaymentProvider();
    const payload = {
      partnerCode: 'MOMO_TEST',
      orderId: 'RES123456',
      requestId: 'req-1',
      amount: 59000,
      orderInfo: 'Resonance Premium',
      orderType: 'momo_wallet',
      transId: '987654321',
      resultCode: 0,
      message: 'Successful.',
      payType: 'qr',
      responseTime: 1700000000,
      extraData: '',
    };

    const raw = [
      `accessKey=${process.env.MOMO_ACCESS_KEY}`,
      `amount=${payload.amount}`,
      `extraData=${payload.extraData}`,
      `message=${payload.message}`,
      `orderId=${payload.orderId}`,
      `orderInfo=${payload.orderInfo}`,
      `orderType=${payload.orderType}`,
      `partnerCode=${payload.partnerCode}`,
      `payType=${payload.payType}`,
      `requestId=${payload.requestId}`,
      `responseTime=${payload.responseTime}`,
      `resultCode=${payload.resultCode}`,
      `transId=${payload.transId}`,
    ].join('&');

    payload.signature = crypto
      .createHmac('sha256', process.env.MOMO_SECRET_KEY)
      .update(raw)
      .digest('hex');

    expect(provider.verifyCallback(payload).valid).toBe(true);
    expect(provider.verifyCallback({ ...payload, amount: 1000 }).valid).toBe(false);
    expect(provider.verifyCallback({ ...payload, signature: 'deadbeef' }).valid).toBe(false);
  });

  it('generates VietQR checkout details and verifies bank transfer webhook signatures', async () => {
    const provider = new BankTransferPaymentProvider();
    const session = await provider.createPayment({
      amount: 59000,
      referenceCode: 'RESABCD1234',
    });

    expect(session.qrCodeUrl).toContain('img.vietqr.io/image/970422-0123456789');
    expect(session.qrCodeUrl).toContain('amount=59000');
    expect(session.bankInfo.transferContent).toBe('RESABCD1234');

    const body = {
      eventId: 'evt-bank-1',
      referenceCode: 'RESABCD1234',
      amount: 59000,
      currency: 'VND',
      status: 'Succeeded',
      providerTransId: 'FT20261209001',
    };
    const sig = provider.buildWebhookSignature(body, process.env.BANK_WEBHOOK_SECRET);

    expect(provider.verifyCallback(body, sig).valid).toBe(true);
    expect(provider.verifyCallback({ ...body, amount: 1 }, sig).valid).toBe(false);
    expect(provider.verifyCallback(body, 'wrong').valid).toBe(false);
  });
});

describe('PaymentService security & integrity controls', () => {
  let service;
  let bankProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.MOMO_PARTNER_CODE = 'MOMO_TEST';
    process.env.MOMO_ACCESS_KEY = 'test_access_key';
    process.env.MOMO_SECRET_KEY = 'test_secret_key';
    process.env.BANK_WEBHOOK_SECRET = 'bank_webhook_secret_123';

    service = new PaymentService();
    bankProvider = new BankTransferPaymentProvider();
  });

  it('rejects MoMo callback with invalid signature', async () => {
    await expect(
      service.handleMomoCallback({
        orderId: 'RES123',
        amount: 59000,
        resultCode: 0,
        signature: 'invalid',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it('blocks duplicate webhook replay via payment_webhook_events', async () => {
    const payload = {
      eventId: 'evt-dupe-1',
      referenceCode: 'RESDUPE01',
      amount: 59000,
      currency: 'VND',
      status: 'Succeeded',
      providerTransId: 'BANK-TX-1',
    };
    const sig = bankProvider.buildWebhookSignature(payload, process.env.BANK_WEBHOOK_SECRET);

    // SELECT id FROM payment_webhook_events returns existing row => duplicate replay
    mockTxClient.query.mockResolvedValueOnce({ rows: [{ id: 'we-existing' }] });

    const res = await service.handleBankWebhook(payload, sig);
    expect(res).toEqual(expect.objectContaining({ duplicate: true }));
  });

  it('rejects bank webhook when amount mismatches payment record', async () => {
    const payload = {
      eventId: 'evt-mismatch-1',
      referenceCode: 'RESMISMATCH',
      amount: 10000, // expected 59000
      currency: 'VND',
      status: 'Succeeded',
      providerTransId: 'BANK-TX-2',
    };
    const sig = bankProvider.buildWebhookSignature(payload, process.env.BANK_WEBHOOK_SECRET);

    mockTxClient.query
      .mockResolvedValueOnce({ rows: [] }) // no duplicate webhook event
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'pay-1',
            user_id: 'user-1',
            plan_id: 'plan-1',
            amount: '59000.00',
            currency: 'VND',
            status: 'Pending',
            reference_code: 'RESMISMATCH',
          },
        ],
      }); // SELECT payment FOR UPDATE

    await expect(service.handleBankWebhook(payload, sig)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('prevents non-owner from reading another user payment', async () => {
    const paymentId = '11111111-1111-4111-8111-111111111111';
    query.mockResolvedValueOnce({
      rows: [
        {
          id: paymentId,
          user_id: 'owner-user',
          status: 'Pending',
          amount: '59000',
          expires_at: new Date(Date.now() + 600000).toISOString(),
        },
      ],
    });

    await expect(
      service.getPaymentById(paymentId, { userId: 'other-user', role: 'listener' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('enforces refund eligibility and rejects over-refunding', async () => {
    const paymentId = '22222222-2222-4222-8222-222222222222';
    mockTxClient.query.mockResolvedValueOnce({
      rows: [
        {
          id: paymentId,
          user_id: 'user-1',
          amount: '59000.00',
          refunded_amount: '0.00',
          currency: 'VND',
          status: 'Pending',
        },
      ],
    });

    await expect(
      service.refundPayment(paymentId, { userId: 'admin-1', role: 'admin' }, { amount: 59000 }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('EntitlementService & StreamController authorization', () => {
  let entitlementService;

  beforeEach(() => {
    jest.clearAllMocks();
    entitlementService = new EntitlementService();
  });

  it('returns free entitlements when user has no active subscription or family', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // direct sub
      .mockResolvedValueOnce({ rows: [] }); // family sub

    const ent = await entitlementService.getUserEntitlements('33333333-3333-4333-8333-333333333333');
    expect(ent.isPremium).toBe(false);
    expect(ent.planCode).toBe('free');
    expect(ent.features).toEqual([]);
  });

  it('grants Premium entitlements to family member when owner has active Family subscription', async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // no direct sub
      .mockResolvedValueOnce({
        rows: [
          {
            subscription_id: 'sub-fam',
            plan_id: 'plan-fam',
            plan_code: 'family',
            plan_name: 'Premium Family',
            plan_type: 'family',
            status: 'Active',
            end_date: new Date(Date.now() + 86400000).toISOString(),
            features_json: {
              maxAudioQuality: 'lossless',
              skipLimitPerHour: null,
              adsEnabled: false,
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          { feature_code: 'AD_FREE' },
          { feature_code: 'LOSSLESS_AUDIO' },
          { feature_code: 'PREMIUM_CONTENT' },
        ],
      });

    const ent = await entitlementService.getUserEntitlements('44444444-4444-4444-8444-444444444444');
    expect(ent.isPremium).toBe(true);
    expect(ent.source).toBe('family');
    expect(ent.features).toContain('LOSSLESS_AUDIO');
    expect(ent.features).toContain('PREMIUM_CONTENT');
  });

  it('blocks Free user from streaming a Premium-only track', async () => {
    const mockTrackService = {
      findById: jest.fn().mockResolvedValue({
        id: 'track-prem-1',
        audio_url: 'https://cdn.example.com/song.mp3',
        is_premium_only: true,
      }),
    };
    const mockEnt = {
      hasFeature: jest.fn().mockResolvedValue(false),
    };
    const controller = new StreamController(mockTrackService, mockEnt);

    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };

    await controller.streamTrack(
      'track-prem-1',
      { user: { id: 'user-free' } },
      {},
      res,
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'PREMIUM_REQUIRED' }),
    );
  });

  it('blocks unauthenticated/non-admin caller from AdminPremiumController', async () => {
    const ctrl = new AdminPremiumController({}, {}, {});
    await expect(
      ctrl.getAllPlans({ headers: {} }),
    ).rejects.toThrow();
  });
});
