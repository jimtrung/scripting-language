import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { sequelize } from '../database/orm';
import {
  User,
  Payment,
  PaymentTransaction,
  PaymentWebhookEvent,
  SubscriptionPlan,
  UserSubscription,
  SubscriptionHistory,
} from '../database/models';
import {
  MomoPaymentProvider,
  getPaymentProvider,
} from './payment-provider';
import { PaymentService, computePeriodEnd } from './payment.service';
import { EntitlementService, ALL_PREMIUM_FEATURES } from './entitlement.service';
import { SubscriptionService } from './subscription.service';
import { PremiumJobsService } from './premium-jobs.service';
import { AdminPremiumController } from './admin-premium.controller';
import { StreamController } from '../track/stream.controller';

jest.mock('../auth/mailer', () => ({
  sendEmail: jest.fn().mockResolvedValue(true),
}));

describe('MoMo Payment Provider (HMAC-SHA256)', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      MOMO_PARTNER_CODE: 'MOMO_TEST_PARTNER',
      MOMO_ACCESS_KEY: 'momo-test-access', // gitleaks:allow
      MOMO_SECRET_KEY: 'momo-test-fixture', // gitleaks:allow
      MOMO_ENDPOINT: 'https://test-payment.momo.vn/v2/gateway/api/create',
      MOMO_REDIRECT_URL: 'http://localhost:5173/premium/checkout',
      MOMO_IPN_URL: 'http://localhost:3000/api/payments/momo/callback',
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('creates signed MoMo payment session and returns payUrl and qrCodeUrl', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        resultCode: 0,
        payUrl: 'https://test-payment.momo.vn/v2/gateway/pay?t=123',
        qrCodeUrl: 'https://test-payment.momo.vn/qr/123',
        deeplink: 'momo://app?action=payWithApp',
      }),
    });

    const provider = new MomoPaymentProvider();
    const res = await provider.createPayment({
      paymentId: 'pay-momo-1',
      referenceCode: 'RESMOMO001',
      amount: 590000,
      description: 'Resonance Premium Yearly',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://test-payment.momo.vn/v2/gateway/api/create');
    const body = JSON.parse(init.body);
    expect(body.orderId).toBe('RESMOMO001');
    expect(body.amount).toBe(590000);
    expect(body.signature).toMatch(/^[a-f0-9]{64}$/);
    expect(res.checkoutUrl).toBe('https://test-payment.momo.vn/v2/gateway/pay?t=123');
    expect(res.qrCodeUrl).toBe('https://test-payment.momo.vn/qr/123');
    expect(res.bankInfo.mode).toBe('momo_live');
  });

  it('verifies valid MoMo HMAC-SHA256 callback signatures and rejects tampered payloads', () => {
    const provider = new MomoPaymentProvider();
    const payload = {
      partnerCode: 'MOMO_TEST_PARTNER',
      orderId: 'RESMOMO001',
      requestId: 'RESMOMO001-123',
      amount: 59000,
      orderInfo: 'Resonance Premium Monthly',
      orderType: 'momo_wallet',
      transId: 4000123456,
      resultCode: 0,
      message: 'Successful.',
      payType: 'qr',
      responseTime: 1765000000000,
      extraData: '',
    };
    payload.signature = provider.buildCallbackSignature(
      payload,
      process.env.MOMO_ACCESS_KEY,
      process.env.MOMO_SECRET_KEY,
    );

    expect(provider.verifyCallback(payload).valid).toBe(true);
    expect(provider.verifyCallback({ ...payload, amount: 100 }).valid).toBe(false);
    expect(provider.verifyCallback({ ...payload, signature: 'badhash' }).valid).toBe(false);
  });

  it('resolves MoMo and SePay in getPaymentProvider and rejects VNPay, standalone VietQR, and unknown providers', () => {
    expect(getPaymentProvider('momo')).toBeInstanceOf(MomoPaymentProvider);
    expect(getPaymentProvider('sepay').name).toBe('sepay');
    expect(() => getPaymentProvider('vnpay')).toThrow(/Unsupported payment provider/i);
    expect(() => getPaymentProvider('bank_transfer')).toThrow(/Unsupported payment provider/i);
    expect(() => getPaymentProvider('vietqr')).toThrow(/Unsupported payment provider/i);
    expect(() => getPaymentProvider('stripe')).toThrow(/Unsupported payment provider/i);
    expect(() => getPaymentProvider('unknown')).toThrow(/Unsupported payment provider/i);
  });
});

describe('PaymentService MoMo integrity, provider enforcement & lifecycle', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  let service;
  let momo;

  beforeEach(() => {
    process.env.MOMO_PARTNER_CODE = 'MOMO_TEST_PARTNER';
    process.env.MOMO_ACCESS_KEY = 'momo-test-access'; // gitleaks:allow
    process.env.MOMO_SECRET_KEY = 'momo-test-fixture'; // gitleaks:allow
    service = new PaymentService();
    momo = new MomoPaymentProvider();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function signMomo(payload) {
    return {
      ...payload,
      signature: momo.buildCallbackSignature(
        payload,
        process.env.MOMO_ACCESS_KEY,
        process.env.MOMO_SECRET_KEY,
      ),
    };
  }

  it('rejects unsupported providers (vnpay, bank_transfer, vietqr, stripe, unknown) on payment creation', async () => {
    for (const unsupported of ['vnpay', 'VNPAY', 'bank_transfer', 'vietqr', 'stripe', 'unknown']) {
      await expect(
        service.createPayment({
          userId,
          provider: unsupported,
          amount: 59000,
        }),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('rejects MoMo callback with invalid signature without touching DB', async () => {
    const txSpy = jest.spyOn(sequelize, 'transaction');
    await expect(
      service.handleMomoCallback({
        orderId: 'RESMOMO1',
        amount: 59000,
        resultCode: 0,
        transId: '12345',
        signature: 'invalid',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(txSpy).not.toHaveBeenCalled();
  });

  it('activates Premium subscription on verified MoMo success callback', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
    jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce(null);

    const mockPayModel = {
      id: 'pay-ok',
      user_id: userId,
      subscription_id: 'sub-pending',
      plan_id: 'plan-m',
      billing_interval: 'monthly',
      amount: '59000.00',
      currency: 'VND',
      status: 'Pending',
      reference_code: 'RESOK01',
      update: jest.fn(async (patch) => ({ ...mockPayModel, ...patch })),
    };
    const mockSubModel = {
      id: 'sub-pending',
      user_id: userId,
      plan_id: 'plan-m',
      status: 'Pending',
      update: jest.fn(async (patch) => ({ ...mockSubModel, ...patch })),
    };

    jest
      .spyOn(Payment, 'findOne')
      .mockResolvedValueOnce(mockPayModel)
      .mockResolvedValueOnce(null);
    jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValueOnce({});
    jest.spyOn(PaymentTransaction, 'create').mockResolvedValueOnce({});
    jest.spyOn(UserSubscription, 'update').mockResolvedValueOnce([0]);
    jest.spyOn(UserSubscription, 'findByPk').mockResolvedValueOnce(mockSubModel);
    jest.spyOn(SubscriptionHistory, 'create').mockResolvedValueOnce({});
    const userUpdateSpy = jest.spyOn(User, 'update').mockResolvedValueOnce([1]);
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce(null);

    const payload = signMomo({
      partnerCode: 'MOMO_TEST_PARTNER',
      orderId: 'RESOK01',
      requestId: 'RESOK01-1',
      amount: 59000,
      orderInfo: 'Resonance Premium Monthly',
      orderType: 'momo_wallet',
      transId: 900001,
      resultCode: 0,
      message: 'Successful.',
      payType: 'qr',
      responseTime: 1765000000000,
      extraData: '',
    });

    const res = await service.handleMomoCallback(payload);
    expect(res.duplicate).toBe(false);
    expect(res.status).toBe('Succeeded');
    expect(res.subscription.status).toBe('Active');
    expect(userUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ is_premium: true }),
      expect.objectContaining({ where: { id: userId }, transaction: fakeTx }),
    );
  });

  it('prevents duplicate MoMo callback replay via payment_webhook_events', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
    jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce({ id: 'evt-existing' });
    const subUpdateSpy = jest.spyOn(UserSubscription, 'update');

    const payload = signMomo({
      partnerCode: 'MOMO_TEST_PARTNER',
      orderId: 'RESDUPE',
      requestId: 'RESDUPE-1',
      amount: 59000,
      orderInfo: 'Resonance Premium Monthly',
      orderType: 'momo_wallet',
      transId: 999001,
      resultCode: 0,
      message: 'Successful.',
      payType: 'qr',
      responseTime: 1765000000000,
      extraData: '',
    });

    const res = await service.handleMomoCallback(payload);
    expect(res.duplicate).toBe(true);
    expect(res.status).toBe('already_processed');
    expect(subUpdateSpy).not.toHaveBeenCalled();
  });

  it('rejects MoMo callback when amount mismatches payment record', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
    jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce(null);
    jest.spyOn(Payment, 'findOne').mockResolvedValueOnce({
      id: 'pay-1',
      user_id: 'u1',
      plan_id: 'p1',
      amount: '59000.00',
      currency: 'VND',
      status: 'Pending',
      reference_code: 'RESMISMATCH',
    });

    const payload = signMomo({
      partnerCode: 'MOMO_TEST_PARTNER',
      orderId: 'RESMISMATCH',
      requestId: 'RESMISMATCH-1',
      amount: 10000,
      orderInfo: 'Resonance Premium Monthly',
      orderType: 'momo_wallet',
      transId: 999002,
      resultCode: 0,
      message: 'Successful.',
      payType: 'qr',
      responseTime: 1765000000000,
      extraData: '',
    });

    await expect(service.handleMomoCallback(payload)).rejects.toThrow(BadRequestException);
  });

  it('never activates subscription when MoMo callback reports failed or cancelled payment', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
    jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);

    const makeMockPay = (ref) => {
      const model = {
        id: `pay-${ref}`,
        user_id: 'u1',
        subscription_id: 'sub-pending',
        plan_id: 'p1',
        amount: '59000.00',
        currency: 'VND',
        status: 'Pending',
        reference_code: ref,
        update: jest.fn(async (patch) => ({ ...model, ...patch })),
      };
      return model;
    };

    jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue({});
    jest.spyOn(PaymentTransaction, 'create').mockResolvedValue({});
    jest.spyOn(UserSubscription, 'update').mockResolvedValue([1]);
    jest.spyOn(User, 'findByPk').mockResolvedValue(null);

    // Failed payment (resultCode !== 0 && !== 1006)
    jest.spyOn(Payment, 'findOne').mockResolvedValueOnce(makeMockPay('RESFAIL01'));
    const failPayload = signMomo({
      partnerCode: 'MOMO_TEST_PARTNER',
      orderId: 'RESFAIL01',
      requestId: 'RESFAIL01-1',
      amount: 59000,
      orderInfo: 'Resonance Premium Monthly',
      orderType: 'momo_wallet',
      transId: 999003,
      resultCode: 1001,
      message: 'Insufficient balance',
      payType: 'qr',
      responseTime: 1765000000000,
      extraData: '',
    });
    const failRes = await service.handleMomoCallback(failPayload);
    expect(failRes.status).toBe('Failed');
    expect(failRes.subscription).toBeNull();

    // Cancelled payment (resultCode === 1006)
    jest.spyOn(Payment, 'findOne').mockResolvedValueOnce(makeMockPay('RESCANCEL01'));
    const cancelPayload = signMomo({
      partnerCode: 'MOMO_TEST_PARTNER',
      orderId: 'RESCANCEL01',
      requestId: 'RESCANCEL01-1',
      amount: 59000,
      orderInfo: 'Resonance Premium Monthly',
      orderType: 'momo_wallet',
      transId: 999004,
      resultCode: 1006,
      message: 'User cancelled payment',
      payType: 'qr',
      responseTime: 1765000000000,
      extraData: '',
    });
    const cancelRes = await service.handleMomoCallback(cancelPayload);
    expect(cancelRes.status).toBe('Cancelled');
    expect(cancelRes.subscription).toBeNull();
  });

  it('computes 1 month for monthly and 12 months for yearly billing periods', () => {
    const start = new Date('2026-01-15T00:00:00.000Z');
    const monthlyEnd = computePeriodEnd(start, 'monthly');
    const yearlyEnd = computePeriodEnd(start, 'yearly');

    expect(monthlyEnd.toISOString()).toBe('2026-02-15T00:00:00.000Z');
    expect(yearlyEnd.toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });
});

describe('Single-Plan Subscription Lifecycle & Entitlements', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  let entitlementService;
  let subscriptionService;
  let mockPaymentService;

  beforeEach(() => {
    entitlementService = new EntitlementService();
    mockPaymentService = {
      createPayment: jest.fn().mockResolvedValue({
        id: 'pay-new',
        checkout_url: 'https://test-payment.momo.vn/v2/gateway/pay?mock=1',
        qr_code_url: 'https://test-payment.momo.vn/qr/mock',
        bank_info: { mode: 'momo_live' },
      }),
    };
    subscriptionService = new SubscriptionService(entitlementService, mockPaymentService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('grants identical Premium features for Monthly and Yearly subscribers', async () => {
    jest.spyOn(User, 'update').mockResolvedValue([1]);
    jest
      .spyOn(UserSubscription, 'findOne')
      .mockResolvedValueOnce({
        id: 'sub-m',
        status: 'Active',
        billing_interval: 'monthly',
        end_date: new Date(Date.now() + 86400000).toISOString(),
        plan: { id: 'plan-m', code: 'premium_monthly', name: 'Premium Monthly' },
      })
      .mockResolvedValueOnce({
        id: 'sub-y',
        status: 'Active',
        billing_interval: 'yearly',
        end_date: new Date(Date.now() + 300 * 86400000).toISOString(),
        plan: { id: 'plan-y', code: 'premium_yearly', name: 'Premium Yearly' },
      });

    const monthlyEnt = await entitlementService.getUserEntitlements(userId);
    const yearlyEnt = await entitlementService.getUserEntitlements(userId);

    expect(monthlyEnt.isPremium).toBe(true);
    expect(yearlyEnt.isPremium).toBe(true);
    expect(monthlyEnt.features).toEqual(ALL_PREMIUM_FEATURES);
    expect(yearlyEnt.features).toEqual(monthlyEnt.features);
  });

  it('revokes Premium entitlements when subscription is expired (Free user access)', async () => {
    jest.spyOn(User, 'update').mockResolvedValue([1]);
    jest.spyOn(UserSubscription, 'findOne').mockResolvedValue(null);

    const hasPremium = await entitlementService.hasActivePremiumSubscription(userId);
    expect(hasPremium).toBe(false);

    const hasLossless = await entitlementService.hasFeature(userId, 'LOSSLESS_AUDIO');
    expect(hasLossless).toBe(false);
  });

  it('prevents duplicate active Premium subscriptions on checkout', async () => {
    jest.spyOn(SubscriptionPlan, 'findOne').mockResolvedValueOnce({
      id: 'plan-m',
      code: 'premium_monthly',
      name: 'Premium Monthly',
      price: 59000,
      currency: 'VND',
      billing_interval: 'monthly',
      duration_months: 1,
      is_active: true,
    });
    jest.spyOn(UserSubscription, 'findOne').mockResolvedValueOnce({ id: 'existing-active-sub' });

    await expect(
      subscriptionService.checkout(userId, { billingInterval: 'monthly', provider: 'momo' }),
    ).rejects.toThrow(ConflictException);
  });

  it('switches Monthly -> Yearly via upgrade checkout and Yearly -> Monthly scheduled at period end', async () => {
    const endDate = new Date(Date.now() + 20 * 86400000).toISOString();

    // 1. Monthly -> Yearly
    jest.spyOn(SubscriptionPlan, 'findOne').mockResolvedValueOnce({
      id: 'plan-y',
      code: 'premium_yearly',
      price: 590000,
      currency: 'VND',
      billing_interval: 'yearly',
      duration_months: 12,
      is_active: true,
    });
    jest.spyOn(UserSubscription, 'findOne').mockResolvedValueOnce({
      id: 'sub-1',
      user_id: userId,
      status: 'Active',
      billing_interval: 'monthly',
      end_date: endDate,
    });

    const upRes = await subscriptionService.switchBillingInterval(userId, {
      billingInterval: 'yearly',
      provider: 'momo',
    });
    expect(upRes.scheduled).toBe(false);
    expect(upRes.billingInterval).toBe('yearly');
    expect(mockPaymentService.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        billingInterval: 'yearly',
        provider: 'momo',
        amount: 590000,
        subscriptionId: 'sub-1',
      }),
    );

    // 2. Yearly -> Monthly (scheduled at end_date, no extra charge)
    jest.spyOn(SubscriptionPlan, 'findOne').mockResolvedValueOnce({
      id: 'plan-m',
      code: 'premium_monthly',
      price: 59000,
      currency: 'VND',
      billing_interval: 'monthly',
      duration_months: 1,
      is_active: true,
    });
    const yearlySubModel = {
      id: 'sub-1',
      user_id: userId,
      status: 'Active',
      billing_interval: 'yearly',
      end_date: endDate,
      update: jest.fn(async (patch) => ({ ...yearlySubModel, ...patch })),
    };
    jest.spyOn(UserSubscription, 'findOne').mockResolvedValueOnce(yearlySubModel);
    jest.spyOn(SubscriptionHistory, 'create').mockResolvedValueOnce({});

    const downRes = await subscriptionService.switchBillingInterval(userId, {
      billingInterval: 'monthly',
    });
    expect(downRes.scheduled).toBe(true);
    expect(downRes.effectiveDate).toBe(endDate);
  });

  it('cancels subscription while preserving access until end_date', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));

    const endDate = new Date(Date.now() + 15 * 86400000).toISOString();
    const activeSub = {
      id: 'sub-c',
      user_id: userId,
      plan_id: 'plan-m',
      status: 'Active',
      end_date: endDate,
      update: jest.fn(async (patch) => ({ ...activeSub, ...patch })),
    };
    jest.spyOn(UserSubscription, 'findOne').mockResolvedValueOnce(activeSub);
    jest.spyOn(SubscriptionHistory, 'create').mockResolvedValueOnce({});

    const res = await subscriptionService.cancel(userId, 'No longer needed');
    expect(res.subscription.status).toBe('Cancelled');
    expect(res.subscription.auto_renew).toBe(false);
  });

  it('expires elapsed subscriptions in maintenance job sweep', async () => {
    const jobs = new PremiumJobsService();
    jest.spyOn(UserSubscription, 'findAll').mockResolvedValueOnce([
      { id: 'sub-exp', user_id: userId, plan_id: 'plan-m' },
    ]);
    jest.spyOn(UserSubscription, 'update').mockResolvedValueOnce([1]);
    jest.spyOn(SubscriptionHistory, 'create').mockResolvedValueOnce({});
    jest.spyOn(User, 'update').mockResolvedValueOnce([1]);
    jest.spyOn(Payment, 'update').mockResolvedValueOnce([2]);

    const summary = await jobs.runMaintenanceSweep();
    expect(summary).toEqual({
      expiredSubscriptions: 1,
      expiredPayments: 2,
      releasedReservations: 0,
    });
  });

  it('blocks Free user from Premium-only stream and blocks non-admin on AdminPremiumController', async () => {
    const streamCtrl = new StreamController(
      { findById: jest.fn().mockResolvedValue({ id: 't1', audio_url: 'https://cdn.example.com/song.mp3', is_premium_only: true }) },
      { hasFeature: jest.fn().mockResolvedValue(false) },
    );
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await streamCtrl.streamTrack('t1', { user: { id: userId } }, {}, res);
    expect(res.status).toHaveBeenCalledWith(403);

    const adminCtrl = new AdminPremiumController({}, {});
    await expect(adminCtrl.getAllPlans({ headers: {} })).rejects.toThrow();
  });
});
