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
} from '@nestjs/common';
import { PaymentService } from './payment.service';
import { requireAuth } from '../auth/jwt-auth.guard';
import { CaptchaService } from '../security/captcha.service';
import { getClientIp } from '../security/security-logger';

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
    return this.paymentService.createPayment({ ...(body || {}), userId });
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
