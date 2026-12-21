import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { SubscriptionPlan, UserSubscription } from '../database/models';
import { getJwtSecret, getJwtIssuer, getJwtAudience, JWT_ALGORITHM } from '../auth/jwt-auth.guard';

function makeAuthReq(userId, role = 'listener') {
  const token = jwt.sign({ sub: userId, role }, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
    expiresIn: '1h',
  });
  return {
    headers: { authorization: `Bearer ${token}` },
    cookies: {},
    ip: '127.0.0.1',
    method: 'POST',
    originalUrl: '/api/payments/create',
  };
}

describe('Payment Security Regression Tests', () => {
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const planId = '33333333-3333-4333-8333-333333333333';
  const subId = '44444444-4444-4444-8444-444444444444';

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('ignores client-supplied amount=0 and derives authoritative plan price server-side', async () => {
    const createPaymentSpy = jest.fn().mockResolvedValue({ id: 'pay-1', status: 'Pending', amount: 49000 });
    jest.spyOn(SubscriptionPlan, 'findOne').mockResolvedValue({
      id: planId,
      code: 'premium_monthly',
      price_monthly: 49000,
      currency: 'VND',
      is_active: true,
    });

    const controller = new PaymentController(
      { createPayment: createPaymentSpy },
      { extractToken: () => '', enforceConditional: jest.fn().mockResolvedValue({ required: false }) },
    );

    await controller.createPayment(
      { amount: 0, currency: 'USD', planId, billingInterval: 'monthly', provider: 'sepay' },
      makeAuthReq(userA),
    );

    expect(createPaymentSpy).toHaveBeenCalledTimes(1);
    const callArg = createPaymentSpy.mock.calls[0][0];
    expect(callArg.amount).toBe(49000);
    expect(callArg.currency).toBe('VND');
    expect(callArg.userId).toBe(userA);
  });

  it('blocks paying for another user subscription via POST /api/payments/create', async () => {
    jest.spyOn(UserSubscription, 'findByPk').mockResolvedValue({
      id: subId,
      user_id: userB,
      plan_id: planId,
      amount: 49000,
      currency: 'VND',
    });

    const controller = new PaymentController(
      { createPayment: jest.fn() },
      { extractToken: () => '', enforceConditional: jest.fn().mockResolvedValue({ required: false }) },
    );

    await expect(
      controller.createPayment({ subscriptionId: subId, amount: 0 }, makeAuthReq(userA)),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects cross-user subscriptionId inside PaymentService.createPayment', async () => {
    jest.spyOn(UserSubscription, 'findByPk').mockResolvedValue({
      id: subId,
      user_id: userB,
    });

    const service = new PaymentService();
    await expect(
      service.createPayment({ userId: userA, subscriptionId: subId, amount: 49000, provider: 'sepay' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects invalid non-UUID subscriptionId in PaymentService.createPayment', async () => {
    const service = new PaymentService();
    await expect(
      service.createPayment({ userId: userA, subscriptionId: 'not-a-uuid', amount: 49000, provider: 'sepay' }),
    ).rejects.toThrow(BadRequestException);
  });
});
