import {
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { sequelize } from '../database/orm';
import {
  User,
  Payment,
  PaymentTransaction,
  PaymentWebhookEvent,
  UserSubscription,
  SubscriptionHistory,
} from '../database/models';
import {
  SepayPaymentProvider,
  MomoPaymentProvider,
  getPaymentProvider,
  maskAccountNumber,
} from './payment-provider';
import { PaymentService } from './payment.service';
import { DiscountService } from './discount.service';

jest.mock('../auth/mailer', () => ({
  sendEmail: jest.fn().mockResolvedValue(true),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PLAN_ID = '22222222-2222-4222-8222-222222222222';
const PAYMENT_ID = '33333333-3333-4333-8333-333333333333';
const SUB_ID = '44444444-4444-4444-8444-444444444444';
const TEST_SECRET = 'sepay-test-fixture'; // gitleaks:allow

describe('SePay Bank-Transfer Integration (.agents/skills/sepay)', () => {
  let paymentService;
  let discountService;
  let sepayProvider;
  const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };

  beforeEach(() => {
    process.env.SEPAY_ENV = 'sandbox';
    process.env.SEPAY_WEBHOOK_SECRET = TEST_SECRET;
    process.env.SEPAY_BANK_CODE = 'MB';
    process.env.SEPAY_ACCOUNT_NUMBER = '0987654321';
    process.env.SEPAY_ACCOUNT_NAME = 'RESONANCE MUSIC';
    process.env.SEPAY_PAYMENT_CODE_PREFIX = 'RES';

    discountService = new DiscountService();
    paymentService = new PaymentService(discountService);
    sepayProvider = new SepayPaymentProvider();
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function makeSignedHmacRequest(payload, secret = TEST_SECRET, tsSec = Math.floor(Date.now() / 1000)) {
    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    const signature = sepayProvider.buildHmacSignature(String(tsSec), rawBody, secret);
    return {
      headers: {
        'x-sepay-timestamp': String(tsSec),
        'x-sepay-signature': signature,
      },
      rawBody,
    };
  }

  describe('Provider Registry & Dynamic VietQR Generation', () => {
    it('supports only momo and sepay, and rejects vnpay and standalone vietqr', async () => {
      expect(getPaymentProvider('momo')).toBeInstanceOf(MomoPaymentProvider);
      expect(getPaymentProvider('sepay')).toBeInstanceOf(SepayPaymentProvider);

      for (const obsolete of ['vnpay', 'VNPAY', 'bank_transfer', 'vietqr']) {
        expect(() => getPaymentProvider(obsolete)).toThrow(/Unsupported payment provider/i);
        await expect(
          paymentService.createPayment({
            userId: USER_ID,
            provider: obsolete,
            amount: 59000,
          }),
        ).rejects.toThrow(BadRequestException);
      }
    });

    it('generates official vietqr.app dynamic QR URL with exact amount and code, without exposing secrets', async () => {
      const res = await sepayProvider.createPayment({
        referenceCode: 'RESABC123456',
        amount: 59000,
      });

      expect(res.qrCodeUrl).toBe(
        'https://vietqr.app/img?acc=0987654321&bank=MB&amount=59000&des=RESABC123456&template=compact',
      );
      expect(res.bankInfo).toEqual(
        expect.objectContaining({
          provider: 'sepay',
          env: 'sandbox',
          bankCode: 'MB',
          bankName: 'MB Bank',
          accountNumber: '0987654321',
          accountName: 'RESONANCE MUSIC',
          transferContent: 'RESABC123456',
        }),
      );
      expect(JSON.stringify(res)).not.toContain(TEST_SECRET);
      expect(maskAccountNumber('0987654321')).toBe('****4321');
    });

    it('prepends SEVQR to VietinBank personal account QR description per SePay bank rules', async () => {
      process.env.SEPAY_BANK_CODE = 'VietinBank';
      process.env.SEPAY_ACCOUNT_NUMBER = '100000005120';
      const res = await sepayProvider.createPayment({
        referenceCode: 'RESABC123456',
        amount: 59000,
      });

      expect(res.bankInfo.bankName).toBe('VietinBank');
      expect(res.bankInfo.transferContent).toBe('SEVQR RESABC123456');
      expect(res.qrCodeUrl).toBe(
        'https://vietqr.app/img?acc=100000005120&bank=VietinBank&amount=59000&des=SEVQR%20RESABC123456&template=compact',
      );
    });
  });

  describe('Webhook Authentication (HMAC-SHA256, API Key, Fail Closed)', () => {
    const samplePayload = {
      id: 92701,
      transferType: 'in',
      transferAmount: 59000,
      accountNumber: '0987654321',
      code: 'RESOK123456',
    };

    it('fails closed (401) when SEPAY_WEBHOOK_SECRET is empty', async () => {
      process.env.SEPAY_WEBHOOK_SECRET = '';
      await expect(
        paymentService.handleSepayWebhook(samplePayload, {
          headers: { authorization: 'Apikey anything' },
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects missing auth, invalid API key, tampered HMAC body, and stale timestamp (>5 min) with 401', async () => {
      await expect(
        paymentService.handleSepayWebhook(samplePayload, { headers: {} }),
      ).rejects.toThrow(UnauthorizedException);

      await expect(
        paymentService.handleSepayWebhook(samplePayload, {
          headers: { authorization: 'Apikey wrong_secret' },
        }),
      ).rejects.toThrow(UnauthorizedException);

      const signed = makeSignedHmacRequest(samplePayload);
      await expect(
        paymentService.handleSepayWebhook(samplePayload, {
          headers: signed.headers,
          rawBody: Buffer.from(JSON.stringify({ ...samplePayload, transferAmount: 1 }), 'utf8'),
        }),
      ).rejects.toThrow(UnauthorizedException);

      const staleTs = Math.floor(Date.now() / 1000) - 600;
      const staleReq = makeSignedHmacRequest(samplePayload, TEST_SECRET, staleTs);
      await expect(
        paymentService.handleSepayWebhook(samplePayload, staleReq),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('Order Matching, Verdict Semantics & Concurrency', () => {
    it('activates Premium via HMAC-SHA256 webhook and replies { success: true }', async () => {
      const payload = {
        id: 92704,
        gateway: 'MBBank',
        transactionDate: '2026-12-18 21:15:00',
        accountNumber: '0987654321',
        code: 'RESOK123456',
        content: 'RESOK123456 chuyen tien',
        transferType: 'in',
        transferAmount: 59000,
        referenceCode: 'FT2612180001',
      };
      const reqMeta = makeSignedHmacRequest(payload);

      const subUpdateMock = jest.fn().mockResolvedValue({
        id: SUB_ID,
        status: 'Active',
        billing_interval: 'monthly',
      });

      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
      const eventCreateSpy = jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue({ id: 'evt-1' });
      jest
        .spyOn(Payment, 'findOne')
        .mockResolvedValueOnce({
          id: PAYMENT_ID,
          user_id: USER_ID,
          subscription_id: SUB_ID,
          plan_id: PLAN_ID,
          billing_interval: 'monthly',
          provider: 'sepay',
          status: 'Pending',
          amount: 59000,
          currency: 'VND',
          reference_code: 'RESOK123456',
          expires_at: new Date(Date.now() + 30 * 60 * 1000),
        })
        .mockResolvedValueOnce(null);
      const payUpdateSpy = jest.spyOn(Payment, 'update').mockResolvedValue([1]);
      jest.spyOn(PaymentTransaction, 'create').mockResolvedValue({});
      jest.spyOn(UserSubscription, 'update').mockResolvedValue([0]);
      jest.spyOn(UserSubscription, 'findByPk').mockResolvedValue({
        id: SUB_ID,
        status: 'Pending',
        plan_id: PLAN_ID,
        update: subUpdateMock,
      });
      jest.spyOn(SubscriptionHistory, 'create').mockResolvedValue({});
      const userUpdateSpy = jest.spyOn(User, 'update').mockResolvedValue([1]);
      jest.spyOn(User, 'findByPk').mockResolvedValue({ email: 'listener@example.com' });

      const res = await paymentService.handleSepayWebhook(payload, reqMeta);

      expect(res.success).toBe(true);
      expect(res.duplicate).toBe(false);
      expect(res.status).toBe('Succeeded');
      expect(payUpdateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'Succeeded', provider_trans_id: 'SEPAY-92704' }),
        expect.objectContaining({
          where: { id: PAYMENT_ID, status: 'Pending', amount: 59000 },
        }),
      );
      expect(eventCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event_id: 'sepay:92704',
          payload: expect.objectContaining({ __verdict: true, __bankReferenceCode: 'FT2612180001' }),
        }),
        expect.any(Object),
      );
      expect(userUpdateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ is_premium: true }),
        expect.any(Object),
      );
    });

    it('extends an active subscription end_date on SePay renewal payment', async () => {
      const existingEnd = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
      const payload = {
        id: 92705,
        transferType: 'in',
        transferAmount: 590000,
        accountNumber: '0987654321',
        code: 'RESRENEW001',
        referenceCode: 'FT2612180002',
      };
      const subUpdateMock = jest.fn().mockImplementation(async (patch) => ({ id: SUB_ID, ...patch }));

      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
      jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue({});
      jest
        .spyOn(Payment, 'findOne')
        .mockResolvedValueOnce({
          id: PAYMENT_ID,
          user_id: USER_ID,
          subscription_id: SUB_ID,
          plan_id: PLAN_ID,
          billing_interval: 'yearly',
          provider: 'sepay',
          status: 'Pending',
          amount: 590000,
          currency: 'VND',
          reference_code: 'RESRENEW001',
          expires_at: new Date(Date.now() + 30 * 60 * 1000),
        })
        .mockResolvedValueOnce(null);
      jest.spyOn(Payment, 'update').mockResolvedValue([1]);
      jest.spyOn(PaymentTransaction, 'create').mockResolvedValue({});
      jest.spyOn(UserSubscription, 'update').mockResolvedValue([0]);
      jest.spyOn(UserSubscription, 'findByPk').mockResolvedValue({
        id: SUB_ID,
        status: 'Active',
        plan_id: PLAN_ID,
        start_date: new Date(Date.now() - 20 * 86400_000),
        end_date: existingEnd,
        update: subUpdateMock,
      });
      jest.spyOn(SubscriptionHistory, 'create').mockResolvedValue({});
      jest.spyOn(User, 'update').mockResolvedValue([1]);
      jest.spyOn(User, 'findByPk').mockResolvedValue(null);

      const res = await paymentService.handleSepayWebhook(payload, {
        headers: { authorization: `Apikey ${TEST_SECRET}` },
      });

      expect(res.success).toBe(true);
      const patch = subUpdateMock.mock.calls[0][0];
      expect(patch.end_date.getTime()).toBeGreaterThan(existingEnd.getTime() + 300 * 86400_000);
    });

    it('replies { success: false } for incorrect amount and does not activate subscription', async () => {
      const payload = {
        id: 92706,
        transferType: 'in',
        transferAmount: 10000,
        accountNumber: '0987654321',
        code: 'RESAMT12345',
      };
      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
      jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue({});
      jest.spyOn(Payment, 'findOne').mockResolvedValue({
        id: PAYMENT_ID,
        user_id: USER_ID,
        subscription_id: SUB_ID,
        status: 'Pending',
        amount: 59000,
        currency: 'VND',
        reference_code: 'RESAMT12345',
        expires_at: new Date(Date.now() + 30 * 60 * 1000),
      });
      const userUpdateSpy = jest.spyOn(User, 'update').mockResolvedValue([0]);

      const res = await paymentService.handleSepayWebhook(payload, {
        headers: { authorization: `Apikey ${TEST_SECRET}` },
      });

      expect(res).toEqual(
        expect.objectContaining({ success: false, status: 'unmatched', reason: 'amount_mismatch' }),
      );
      expect(userUpdateSpy).not.toHaveBeenCalled();
    });

    it('replies { success: false } for unknown payment reference or empty code (never regex-parses content)', async () => {
      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
      jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue({});
      const findPaySpy = jest.spyOn(Payment, 'findOne').mockResolvedValue(null);

      const emptyCodeRes = await paymentService.handleSepayWebhook(
        {
          id: 92707,
          transferType: 'in',
          transferAmount: 59000,
          accountNumber: '0987654321',
          code: null,
          content: 'RESOK123456 in content only',
        },
        { headers: { authorization: `Apikey ${TEST_SECRET}` } },
      );
      expect(emptyCodeRes).toEqual(
        expect.objectContaining({ success: false, reason: 'missing_payment_code' }),
      );
      expect(findPaySpy).not.toHaveBeenCalled();

      const unknownRes = await paymentService.handleSepayWebhook(
        {
          id: 92708,
          transferType: 'in',
          transferAmount: 59000,
          accountNumber: '0987654321',
          code: 'RESUNKNOWN99',
        },
        { headers: { authorization: `Apikey ${TEST_SECRET}` } },
      );
      expect(unknownRes).toEqual(
        expect.objectContaining({ success: false, reason: 'unknown_payment_reference' }),
      );
    });

    it('replies { success: false } for expired payment and marks it Expired without activating', async () => {
      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
      jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue({});
      jest.spyOn(Payment, 'findOne').mockResolvedValue({
        id: PAYMENT_ID,
        user_id: USER_ID,
        subscription_id: SUB_ID,
        status: 'Pending',
        amount: 59000,
        currency: 'VND',
        reference_code: 'RESEXP12345',
        expires_at: new Date(Date.now() - 60_000),
      });
      const payUpdateSpy = jest.spyOn(Payment, 'update').mockResolvedValue([1]);
      const userUpdateSpy = jest.spyOn(User, 'update').mockResolvedValue([0]);

      const res = await paymentService.handleSepayWebhook(
        {
          id: 92709,
          transferType: 'in',
          transferAmount: 59000,
          accountNumber: '0987654321',
          code: 'RESEXP12345',
        },
        { headers: { authorization: `Apikey ${TEST_SECRET}` } },
      );

      expect(res).toEqual(
        expect.objectContaining({ success: false, reason: 'payment_expired_or_cancelled' }),
      );
      expect(payUpdateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'Expired' }),
        expect.any(Object),
      );
      expect(userUpdateSpy).not.toHaveBeenCalled();
    });

    it('repeats the exact first verdict on duplicate webhook replay (same id)', async () => {
      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce({
        event_id: 'sepay:92704',
        payload: { __verdict: true },
      });
      const paidReplay = await paymentService.handleSepayWebhook(
        { id: 92704, transferType: 'in', transferAmount: 59000, code: 'RESOK123456' },
        { headers: { authorization: `Apikey ${TEST_SECRET}` } },
      );
      expect(paidReplay).toEqual(expect.objectContaining({ success: true, duplicate: true }));

      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce({
        event_id: 'sepay:92706',
        payload: { __verdict: false },
      });
      const failedReplay = await paymentService.handleSepayWebhook(
        { id: 92706, transferType: 'in', transferAmount: 10000, code: 'RESAMT12345' },
        { headers: { authorization: `Apikey ${TEST_SECRET}` } },
      );
      expect(failedReplay).toEqual(expect.objectContaining({ success: false, duplicate: true }));
    });

    it('handles second transfer for already-paid order and concurrent race safely with one fulfilment', async () => {
      // Second transfer with new SePay ID for an already-Succeeded order
      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce(null);
      jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValueOnce({});
      jest.spyOn(Payment, 'findOne').mockResolvedValueOnce({
        id: PAYMENT_ID,
        status: 'Succeeded',
        amount: 59000,
        reference_code: 'RESOK123456',
      });
      const userUpdateSpy = jest.spyOn(User, 'update').mockResolvedValue([0]);

      const secondPayRes = await paymentService.handleSepayWebhook(
        {
          id: 92799,
          transferType: 'in',
          transferAmount: 59000,
          accountNumber: '0987654321',
          code: 'RESOK123456',
        },
        { headers: { authorization: `Apikey ${TEST_SECRET}` } },
      );
      expect(secondPayRes).toEqual(
        expect.objectContaining({ success: false, reason: 'order_already_paid' }),
      );
      expect(userUpdateSpy).not.toHaveBeenCalled();

      // Concurrent writer lost the conditional UPDATE (0 rows affected)
      jest.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValueOnce(null);
      jest.spyOn(PaymentWebhookEvent, 'create').mockResolvedValueOnce({});
      jest
        .spyOn(Payment, 'findOne')
        .mockResolvedValueOnce({
          id: PAYMENT_ID,
          status: 'Pending',
          amount: 59000,
          reference_code: 'RESRACE0001',
          expires_at: new Date(Date.now() + 30 * 60 * 1000),
        })
        .mockResolvedValueOnce(null);
      jest.spyOn(Payment, 'update').mockResolvedValueOnce([0]); // 0 rows updated!

      const raceRes = await paymentService.handleSepayWebhook(
        {
          id: 92800,
          transferType: 'in',
          transferAmount: 59000,
          accountNumber: '0987654321',
          code: 'RESRACE0001',
        },
        { headers: { authorization: `Apikey ${TEST_SECRET}` } },
      );
      expect(raceRes).toEqual(
        expect.objectContaining({ success: false, reason: 'concurrent_state_transition' }),
      );
      expect(userUpdateSpy).not.toHaveBeenCalled();
    });
  });
});
