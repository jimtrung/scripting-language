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
  VnpayPaymentProvider,
  BankTransferPaymentProvider,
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

describe('VNPay QR Payment Provider (HMAC-SHA512)', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      VNPAY_TMN_CODE: 'TEST_TMN',
      VNPAY_HASH_SECRET: 'vnpay_test_secret_key_123456',
      VNPAY_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
      VNPAY_RETURN_URL: 'http://localhost:5173/premium/checkout',
    };
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('builds signed VNPay checkout URL for Monthly & Yearly amounts', async () => {
    const provider = new VnpayPaymentProvider();
    const res = await provider.createPayment({
      referenceCode: 'RESVNP001',
      amount: 590000,
      orderInfo: 'Resonance Premium Yearly',
    });

    expect(res.checkoutUrl).toContain('https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?');
    expect(res.checkoutUrl).toContain('vnp_Amount=59000000'); // VND * 100
    expect(res.checkoutUrl).toContain('vnp_TxnRef=RESVNP001');
    expect(res.checkoutUrl).toContain('vnp_SecureHash=');
  });

  it('verifies valid VNPay HMAC-SHA512 IPN signatures and rejects tampered params', () => {
    const provider = new VnpayPaymentProvider();
    const params = {
      vnp_TmnCode: 'TEST_TMN',
      vnp_Amount: '5900000',
      vnp_CurrCode: 'VND',
      vnp_TxnRef: 'RESVNP001',
      vnp_OrderInfo: 'Resonance Premium Monthly',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: '14001234',
      vnp_PayDate: '20261209180000',
    };
    params.vnp_SecureHash = provider.buildSecureHash(params, process.env.VNPAY_HASH_SECRET);

    expect(provider.verifyCallback(params).valid).toBe(true);
    expect(provider.verifyCallback({ ...params, vnp_Amount: '100' }).valid).toBe(false);
    expect(provider.verifyCallback({ ...params, vnp_SecureHash: 'badhash' }).valid).toBe(false);
  });
});

describe('PaymentService VNPay IPN integrity & lifecycle', () => {
  let service;
  let vnpay;

  beforeEach(() => {
    process.env.VNPAY_TMN_CODE = 'TEST_TMN';
    process.env.VNPAY_HASH_SECRET = 'vnpay_test_secret_key_123456';
    service = new PaymentService();
    vnpay = new VnpayPaymentProvider();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function signVnpay(params) {
    return {
      ...params,
      vnp_SecureHash: vnpay.buildSecureHash(params, process.env.VNPAY_HASH_SECRET),
    };
  }

  it('rejects VNPay IPN with invalid signature without touching DB', async () => {
    const txSpy = jest.spyOn(sequelize, 'transaction');
    await expect(
      service.handleVnpayIpn({
        vnp_TxnRef: 'RESVNP1',
        vnp_Amount: '5900000',
        vnp_ResponseCode: '00',
        vnp_SecureHash: 'invalid',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(txSpy).not.toHaveBeenCalled();
  });

  it('prevents duplicate VNPay IPN replay via payment_webhook_events', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
    jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce({ id: 'evt-existing' });

    const params = signVnpay({
      vnp_TxnRef: 'RESDUPE',
      vnp_Amount: '5900000',
      vnp_CurrCode: 'VND',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: '999001',
    });

    const res = await service.handleVnpayIpn(params);
    expect(res.duplicate).toBe(true);
    expect(res.RspCode).toBe('02');
  });

  it('rejects VNPay IPN when amount mismatches payment record', async () => {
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

    const params = signVnpay({
      vnp_TxnRef: 'RESMISMATCH',
      vnp_Amount: '1000000',
      vnp_CurrCode: 'VND',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: '999002',
    });

    await expect(service.handleVnpayIpn(params)).rejects.toThrow(BadRequestException);
  });

  it('never activates subscription when VNPay IPN reports failed payment', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
    jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce(null);

    const mockPayModel = {
      id: 'pay-fail',
      user_id: 'u1',
      subscription_id: 'sub-pending',
      plan_id: 'p1',
      amount: '59000.00',
      currency: 'VND',
      status: 'Pending',
      reference_code: 'RESFAIL01',
      update: jest.fn(async (patch) => ({ ...mockPayModel, ...patch })),
    };
    jest.spyOn(Payment, 'findOne').mockResolvedValueOnce(mockPayModel);
    jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValueOnce({});
    jest.spyOn(PaymentTransaction, 'create').mockResolvedValueOnce({});
    jest.spyOn(UserSubscription, 'update').mockResolvedValueOnce([1]);
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce(null);

    const params = signVnpay({
      vnp_TxnRef: 'RESFAIL01',
      vnp_Amount: '5900000',
      vnp_CurrCode: 'VND',
      vnp_ResponseCode: '51',
      vnp_TransactionStatus: '02',
      vnp_TransactionNo: '999003',
    });

    const res = await service.handleVnpayIpn(params);
    expect(res.status).toBe('Failed');
    expect(res.subscription).toBeNull();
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
        checkout_url: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?mock=1',
        qr_code_url: null,
        bank_info: null,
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
      subscriptionService.checkout(userId, { billingInterval: 'monthly', provider: 'vnpay' }),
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
      provider: 'vnpay',
    });
    expect(upRes.scheduled).toBe(false);
    expect(upRes.billingInterval).toBe('yearly');
    expect(mockPaymentService.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ billingInterval: 'yearly', amount: 590000, subscriptionId: 'sub-1' }),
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

  it('still supports VietQR BankTransferPaymentProvider QR generation', async () => {
    const bank = new BankTransferPaymentProvider();
    const out = await bank.createPayment({ referenceCode: 'RESBANK1', amount: 59000 });
    expect(out.qrCodeUrl).toContain('img.vietqr.io');
    expect(out.bankInfo.transferContent).toBe('RESBANK1');
  });
});
