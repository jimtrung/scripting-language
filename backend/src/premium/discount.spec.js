import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { sequelize } from '../database/orm';
import {
  User,
  Discount,
  DiscountRedemption,
  Payment,
  PaymentTransaction,
  PaymentWebhookEvent,
  SubscriptionPlan,
  UserSubscription,
  SubscriptionHistory,
} from '../database/models';
import { DiscountService, computeDiscountAmounts } from './discount.service';
import { AdminDiscountController } from './discount.controller';
import { PaymentService } from './payment.service';
import { MomoPaymentProvider } from './payment-provider';
import { PremiumJobsService } from './premium-jobs.service';
import { getJwtSecret, getJwtIssuer, getJwtAudience } from '../auth/jwt-auth.guard';

jest.mock('../auth/mailer', () => ({
  sendEmail: jest.fn().mockResolvedValue(true),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const DISCOUNT_ID = '33333333-3333-4333-8333-333333333333';
const PAYMENT_ID = '44444444-4444-4444-8444-444444444444';
const SUB_ID = '55555555-5555-4555-8555-555555555555';

function makeAuthReq(userId, role) {
  const token = jwt.sign({ sub: userId, role }, getJwtSecret(), {
    algorithm: 'HS256',
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
    expiresIn: '1h',
  });
  return { headers: { authorization: `Bearer ${token}` }, ip: '127.0.0.1' };
}

describe('Discount Management & Redemption Lifecycle', () => {
  let discountService;

  beforeEach(() => {
    discountService = new DiscountService();
    jest.spyOn(DiscountRedemption, 'update').mockResolvedValue([0]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Price Calculation (Percentage & Fixed)', () => {
    it('calculates percentage discount accurately and respects max_discount_amount cap', () => {
      expect(
        computeDiscountAmounts(100000, {
          discount_type: 'percentage',
          discount_value: 20,
          max_discount_amount: null,
        }),
      ).toEqual({ originalAmount: 100000, discountAmount: 20000, finalAmount: 80000 });

      expect(
        computeDiscountAmounts(590000, {
          discount_type: 'percentage',
          discount_value: 25,
          max_discount_amount: 50000,
        }),
      ).toEqual({ originalAmount: 590000, discountAmount: 50000, finalAmount: 540000 });
    });

    it('calculates fixed amount discount and never produces a negative final amount', () => {
      expect(
        computeDiscountAmounts(59000, {
          discount_type: 'fixed',
          discount_value: 20000,
        }),
      ).toEqual({ originalAmount: 59000, discountAmount: 20000, finalAmount: 39000 });

      expect(
        computeDiscountAmounts(59000, {
          discount_type: 'fixed',
          discount_value: 100000,
        }),
      ).toEqual({ originalAmount: 59000, discountAmount: 59000, finalAmount: 0 });
    });
  });

  describe('Validation Rules & Restrictions', () => {
    beforeEach(() => {
      jest.spyOn(SubscriptionPlan, 'findOne').mockResolvedValue({
        id: 'plan-1',
        code: 'premium_monthly',
        price: 59000,
        currency: 'VND',
        is_active: true,
      });
    });

    it('validates an eligible active percentage discount code', async () => {
      jest.spyOn(Discount, 'findOne').mockResolvedValue({
        id: DISCOUNT_ID,
        code: 'SAVE20',
        description: '20% off',
        discount_type: 'percentage',
        discount_value: 20,
        min_purchase_amount: 0,
        max_discount_amount: null,
        max_total_redemptions: 100,
        max_redemptions_per_user: 1,
        starts_at: new Date(Date.now() - 60_000),
        expires_at: new Date(Date.now() + 3600_000),
        is_active: true,
        is_archived: false,
        first_time_only: false,
        applicable_products: ['premium_monthly', 'premium_yearly'],
      });
      jest.spyOn(DiscountRedemption, 'count').mockResolvedValue(0);

      const result = await discountService.validateDiscountForUser({
        code: ' save20 ',
        userId: USER_ID,
        billingInterval: 'monthly',
      });

      expect(result.valid).toBe(true);
      expect(result.code).toBe('SAVE20');
      expect(result.original_amount).toBe(59000);
      expect(result.discount_amount).toBe(11800);
      expect(result.final_amount).toBe(47200);
    });

    it('rejects unknown, inactive, and expired discount codes', async () => {
      jest.spyOn(Discount, 'findOne').mockResolvedValueOnce(null);
      await expect(
        discountService.validateDiscountForUser({ code: 'MISSING', userId: USER_ID }),
      ).rejects.toThrow(NotFoundException);

      jest.spyOn(Discount, 'findOne').mockResolvedValueOnce({
        id: DISCOUNT_ID,
        code: 'INACTIVE',
        is_active: false,
        is_archived: false,
      });
      await expect(
        discountService.validateDiscountForUser({ code: 'INACTIVE', userId: USER_ID }),
      ).rejects.toThrow(BadRequestException);

      jest.spyOn(Discount, 'findOne').mockResolvedValueOnce({
        id: DISCOUNT_ID,
        code: 'OLD',
        is_active: true,
        is_archived: false,
        expires_at: new Date(Date.now() - 1000),
      });
      await expect(
        discountService.validateDiscountForUser({ code: 'OLD', userId: USER_ID }),
      ).rejects.toThrow(/expired/i);
    });

    it('enforces minimum purchase amount, total redemption limit, and per-user limit', async () => {
      // Min purchase check (59,000 < 100,000)
      jest.spyOn(Discount, 'findOne').mockResolvedValueOnce({
        id: DISCOUNT_ID,
        code: 'BIGORDER',
        discount_type: 'fixed',
        discount_value: 20000,
        min_purchase_amount: 100000,
        is_active: true,
        is_archived: false,
        applicable_products: ['premium_monthly', 'premium_yearly'],
      });
      await expect(
        discountService.validateDiscountForUser({
          code: 'BIGORDER',
          userId: USER_ID,
          billingInterval: 'monthly',
        }),
      ).rejects.toThrow(/Minimum purchase/i);

      // Total redemption limit reached
      jest.spyOn(Discount, 'findOne').mockResolvedValueOnce({
        id: DISCOUNT_ID,
        code: 'LIMITED',
        discount_type: 'fixed',
        discount_value: 10000,
        min_purchase_amount: 0,
        max_total_redemptions: 5,
        max_redemptions_per_user: 1,
        is_active: true,
        is_archived: false,
        applicable_products: ['premium_monthly'],
      });
      jest.spyOn(DiscountRedemption, 'count').mockResolvedValueOnce(5);
      await expect(
        discountService.validateDiscountForUser({ code: 'LIMITED', userId: USER_ID }),
      ).rejects.toThrow(/redemption limit/i);

      // Per-user limit reached
      jest.spyOn(Discount, 'findOne').mockResolvedValueOnce({
        id: DISCOUNT_ID,
        code: 'ONCE',
        discount_type: 'fixed',
        discount_value: 10000,
        min_purchase_amount: 0,
        max_total_redemptions: 100,
        max_redemptions_per_user: 1,
        is_active: true,
        is_archived: false,
        applicable_products: ['premium_monthly'],
      });
      jest
        .spyOn(DiscountRedemption, 'count')
        .mockResolvedValueOnce(10) // total
        .mockResolvedValueOnce(1); // per user
      await expect(
        discountService.validateDiscountForUser({ code: 'ONCE', userId: USER_ID }),
      ).rejects.toThrow(/usage limit/i);
    });

    it('enforces first-time subscriber only restriction', async () => {
      jest.spyOn(Discount, 'findOne').mockResolvedValue({
        id: DISCOUNT_ID,
        code: 'FIRST50',
        discount_type: 'percentage',
        discount_value: 50,
        min_purchase_amount: 0,
        is_active: true,
        is_archived: false,
        first_time_only: true,
        applicable_products: ['premium_monthly'],
      });
      jest.spyOn(UserSubscription, 'findOne').mockResolvedValue({ id: SUB_ID });
      jest.spyOn(Payment, 'findOne').mockResolvedValue(null);

      await expect(
        discountService.validateDiscountForUser({ code: 'FIRST50', userId: USER_ID }),
      ).rejects.toThrow(/first-time/i);
    });
  });

  describe('Atomic Concurrency Protection & Payment Callback Lifecycle', () => {
    it('locks discount row with FOR UPDATE and rejects second concurrent reservation when limit is 1', async () => {
      const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));

      const discountRow = {
        id: DISCOUNT_ID,
        code: 'SINGLEUSE',
        discount_type: 'fixed',
        discount_value: 20000,
        min_purchase_amount: 0,
        max_total_redemptions: 1,
        max_redemptions_per_user: 1,
        is_active: true,
        is_archived: false,
        first_time_only: false,
        applicable_products: ['premium_monthly'],
      };

      const findOneSpy = jest.spyOn(Discount, 'findOne').mockResolvedValue(discountRow);
      let activeSlots = 0;
      jest.spyOn(DiscountRedemption, 'count').mockImplementation(async () => activeSlots);
      jest.spyOn(DiscountRedemption, 'create').mockImplementation(async (payload) => {
        activeSlots += 1;
        return { id: 'red-1', ...payload };
      });

      const first = await discountService.reserveDiscountForCheckout({
        code: 'SINGLEUSE',
        userId: USER_ID,
        productCode: 'premium_monthly',
        originalAmount: 59000,
        paymentId: PAYMENT_ID,
        reservationExpiresAt: new Date(Date.now() + 900_000),
      });
      expect(first.finalAmount).toBe(39000);
      expect(findOneSpy).toHaveBeenCalledWith(
        expect.objectContaining({ lock: 'UPDATE', transaction: fakeTx }),
      );

      await expect(
        discountService.reserveDiscountForCheckout({
          code: 'SINGLEUSE',
          userId: ADMIN_ID,
          productCode: 'premium_monthly',
          originalAmount: 59000,
          paymentId: '66666666-6666-4666-8666-666666666666',
          reservationExpiresAt: new Date(Date.now() + 900_000),
        }),
      ).rejects.toThrow(/redemption limit/i);
    });

    it('confirms redemption on verified MoMo success and releases on cancellation', async () => {
      process.env.MOMO_PARTNER_CODE = 'MOMO_TEST_PARTNER';
      process.env.MOMO_ACCESS_KEY = 'momo-test-access'; // gitleaks:allow
      process.env.MOMO_SECRET_KEY = 'momo-test-fixture'; // gitleaks:allow
      const momo = new MomoPaymentProvider();
      const paymentService = new PaymentService(discountService);
      const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));

      const confirmSpy = jest
        .spyOn(discountService, 'confirmRedemptionForPayment')
        .mockResolvedValue({ status: 'confirmed' });
      const releaseSpy = jest
        .spyOn(discountService, 'releaseRedemptionForPayment')
        .mockResolvedValue({ status: 'released' });

      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
      jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue({});
      jest.spyOn(PaymentTransaction, 'create').mockResolvedValue({});
      jest.spyOn(UserSubscription, 'update').mockResolvedValue([1]);
      jest.spyOn(UserSubscription, 'findByPk').mockResolvedValue({
        id: SUB_ID,
        status: 'Pending',
        plan_id: 'plan-1',
        update: jest.fn().mockResolvedValue({ id: SUB_ID, status: 'Active' }),
      });
      jest.spyOn(SubscriptionHistory, 'create').mockResolvedValue({});
      jest.spyOn(User, 'update').mockResolvedValue([1]);
      jest.spyOn(User, 'findByPk').mockResolvedValue({ email: 'u@example.com' });

      const makePaymentModel = (status = 'Pending') => ({
        id: PAYMENT_ID,
        user_id: USER_ID,
        subscription_id: SUB_ID,
        plan_id: 'plan-1',
        billing_interval: 'monthly',
        provider: 'momo',
        status,
        amount: 39000,
        currency: 'VND',
        reference_code: 'RESDISC01',
        discount_id: DISCOUNT_ID,
        update: jest.fn().mockImplementation(async (patch) => ({
          id: PAYMENT_ID,
          user_id: USER_ID,
          subscription_id: SUB_ID,
          plan_id: 'plan-1',
          billing_interval: 'monthly',
          amount: 39000,
          currency: 'VND',
          reference_code: 'RESDISC01',
          discount_id: DISCOUNT_ID,
          ...patch,
        })),
      });

      // 1. Payment success confirms discount redemption
      jest
        .spyOn(Payment, 'findOne')
        .mockResolvedValueOnce(makePaymentModel('Pending'))
        .mockResolvedValueOnce(null);
      const okPayload = {
        partnerCode: 'MOMO_TEST_PARTNER',
        orderId: 'RESDISC01',
        requestId: 'RESDISC01-1',
        amount: 39000,
        orderInfo: 'Resonance Premium',
        orderType: 'momo_wallet',
        transId: 99001,
        resultCode: 0,
        message: 'Successful.',
        payType: 'qr',
        responseTime: 1765000000000,
        extraData: '',
      };
      okPayload.signature = momo.buildCallbackSignature(
        okPayload,
        process.env.MOMO_ACCESS_KEY,
        process.env.MOMO_SECRET_KEY,
      );
      const okRes = await paymentService.handleMomoCallback(okPayload);
      expect(okRes.status).toBe('Succeeded');
      expect(confirmSpy).toHaveBeenCalledWith(PAYMENT_ID, fakeTx);

      // 2. Payment cancellation releases discount reservation
      jest.spyOn(Payment, 'findOne').mockResolvedValueOnce(makePaymentModel('Pending'));
      const cancelPayload = {
        partnerCode: 'MOMO_TEST_PARTNER',
        orderId: 'RESDISC01',
        requestId: 'RESDISC01-2',
        amount: 39000,
        orderInfo: 'Resonance Premium',
        orderType: 'momo_wallet',
        transId: 99002,
        resultCode: 1006,
        message: 'User cancelled',
        payType: 'qr',
        responseTime: 1765000000000,
        extraData: '',
      };
      cancelPayload.signature = momo.buildCallbackSignature(
        cancelPayload,
        process.env.MOMO_ACCESS_KEY,
        process.env.MOMO_SECRET_KEY,
      );
      const cancelRes = await paymentService.handleMomoCallback(cancelPayload);
      expect(cancelRes.status).toBe('Cancelled');
      expect(releaseSpy).toHaveBeenCalledWith(PAYMENT_ID, expect.any(String), fakeTx, 'released');
    });

    it('releases expired reservations during scheduled maintenance sweep', async () => {
      jest.spyOn(UserSubscription, 'findAll').mockResolvedValue([]);
      jest.spyOn(Payment, 'update').mockResolvedValue([2]);
      jest.spyOn(DiscountRedemption, 'update').mockResolvedValueOnce([3]);

      const jobs = new PremiumJobsService();
      const summary = await jobs.runMaintenanceSweep();
      expect(summary.expiredPayments).toBe(2);
      expect(summary.releasedReservations).toBe(3);
    });
  });

  describe('Admin Authorization & CSV Export Security', () => {
    it('blocks non-admin users from managing discounts', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({ role: 'listener' });
      const ctrl = new AdminDiscountController(discountService);
      const req = makeAuthReq(USER_ID, 'listener');
      await expect(ctrl.list('', 'all', 'all', 1, 20, req)).rejects.toThrow(ForbiddenException);
    });

    it('neutralizes CSV formula injection in exported discount descriptions', async () => {
      jest.spyOn(Discount, 'findAll').mockResolvedValue([
        {
          id: DISCOUNT_ID,
          code: 'SAFE10',
          description: '=CMD("calc")',
          discount_type: 'percentage',
          discount_value: 10,
          min_purchase_amount: 0,
          max_discount_amount: null,
          max_total_redemptions: 10,
          max_redemptions_per_user: 1,
          is_active: true,
          is_archived: false,
          first_time_only: false,
          applicable_products: ['premium_monthly'],
          created_at: new Date('2026-12-01T00:00:00Z'),
        },
      ]);
      jest.spyOn(DiscountRedemption, 'findAll').mockResolvedValue([]);

      const csv = await discountService.exportDiscountsCsv();
      expect(csv).toContain("'=CMD");
      expect(csv).not.toContain(',=CMD');
    });
  });
});
