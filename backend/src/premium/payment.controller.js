import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Param,
  Query,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PaymentService } from './payment.service';
import { requireAuth } from '../auth/jwt-auth.guard';
import { CaptchaService } from '../security/captcha.service';
import { getClientIp } from '../security/security-logger';
import { isUuid } from '../database/orm';
import { SubscriptionPlan, UserSubscription } from '../database/models';

@Controller('api/payments')
@Dependencies(PaymentService, CaptchaService)
export class PaymentController {
  constructor(paymentService, captchaService) {
    this.paymentService = paymentService;
    this.captchaService = captchaService || new CaptchaService();
  }

  @Post('create')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createPayment(body, req) {
    const { userId } = requireAuth(req);
    const remoteIp = getClientIp(req);
    await this.captchaService.enforceConditional(
      'payment_create',
      `user:${userId}`,
      this.captchaService.extractToken(req, body),
      { remoteIp, expectedAction: 'payment_create', threshold: 5, windowSec: 300 },
    );

    const input = body && typeof body === 'object' ? body : {};
    const subscriptionId = input.subscriptionId || input.subscription_id || null;
    const requestedPlanId = input.planId || input.plan_id || null;
    const requestedInterval =
      String(input.billingInterval || input.billing_interval || 'monthly').toLowerCase() === 'yearly' ||
      String(input.billingInterval || input.billing_interval || 'monthly').toLowerCase() === 'annual'
        ? 'yearly'
        : 'monthly';

    // Never trust client-supplied `amount` or `currency`. Derive authoritative pricing server-side.
    let authoritativeAmount = null;
    let authoritativeCurrency = 'VND';
    let resolvedPlanId = requestedPlanId;
    let resolvedProductCode = input.productCode || input.product_code || null;

    if (subscriptionId) {
      if (!isUuid(subscriptionId)) {
        throw new BadRequestException('Invalid subscriptionId');
      }
      const sub = await UserSubscription.findByPk(subscriptionId, {
        attributes: ['id', 'user_id', 'plan_id', 'amount', 'currency', 'billing_interval'],
      });
      if (!sub) {
        throw new NotFoundException('Subscription not found');
      }
      if (sub.user_id !== userId) {
        throw new ForbiddenException('You do not have permission to pay for this subscription');
      }
      resolvedPlanId = sub.plan_id || resolvedPlanId;
      authoritativeAmount = Number(sub.amount);
      authoritativeCurrency = sub.currency || 'VND';
    }

    if (authoritativeAmount === null) {
      let plan = null;
      if (resolvedPlanId && isUuid(resolvedPlanId)) {
        plan = await SubscriptionPlan.findOne({ where: { id: resolvedPlanId, is_active: true } });
      } else if (resolvedProductCode) {
        plan = await SubscriptionPlan.findOne({
          where: { code: String(resolvedProductCode), is_active: true },
        });
      } else {
        const defaultCode = requestedInterval === 'yearly' ? 'premium_yearly' : 'premium_monthly';
        plan = await SubscriptionPlan.findOne({ where: { code: defaultCode, is_active: true } });
      }
      if (!plan) {
        throw new BadRequestException('Valid active subscription plan is required');
      }
      resolvedPlanId = plan.id;
      resolvedProductCode = plan.code;
      authoritativeAmount = Number(
        requestedInterval === 'yearly'
          ? (plan.price_yearly ?? plan.price_monthly ?? plan.price ?? 0)
          : (plan.price_monthly ?? plan.price ?? 0),
      );
      authoritativeCurrency = plan.currency || 'VND';
    }

    if (!Number.isFinite(authoritativeAmount) || authoritativeAmount < 0) {
      throw new BadRequestException('Unable to determine authoritative payment amount');
    }

    return this.paymentService.createPayment({
      userId,
      subscriptionId,
      planId: resolvedPlanId,
      productCode: resolvedProductCode,
      billingInterval: requestedInterval,
      provider: input.provider || 'sepay',
      amount: authoritativeAmount,
      currency: authoritativeCurrency,
      description:
        typeof input.description === 'string' && input.description.trim()
          ? input.description.trim().slice(0, 120)
          : 'Resonance Premium Subscription',
      idempotencyKey: input.idempotencyKey || input.idempotency_key || null,
      discountCode: input.discountCode || input.discount_code || null,
    });
  }

  @Get('history')
  @Bind(Query('page'), Query('pageSize'), Query('status'), Query('provider'), Query('sort'), Req())
  async getHistory(page, pageSize, status, provider, sort, req) {
    const { userId } = requireAuth(req);
    return this.paymentService.getPaymentHistory(userId, {
      page,
      pageSize,
      status,
      provider,
      sort,
    });
  }

  @Get(':id')
  @Bind(Param('id'), Req())
  async getById(id, req) {
    const actor = requireAuth(req);
    return this.paymentService.getPaymentById(id, actor);
  }

  /**
   * Public MoMo IPN callback (authenticated strictly via HMAC-SHA256 signature).
   */
  @Post('momo/callback')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async momoCallback(body) {
    return this.paymentService.handleMomoCallback(body || {});
  }

  /**
   * Public SePay Webhook (authenticated via HMAC-SHA256 over rawBody or `Authorization: Apikey`).
   * Replies 200 `{ success: true }` only when the transfer paid an order,
   * 200 `{ success: false }` for unmatched / invalid-amount / expired / duplicate-payment transfers,
   * and 401 on invalid/missing authentication.
   */
  @Post('webhook/sepay')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async sepayWebhook(body, req) {
    return this.paymentService.handleSepayWebhook(body || {}, {
      headers: req?.headers || {},
      rawBody: req?.rawBody ?? null,
    });
  }
}
