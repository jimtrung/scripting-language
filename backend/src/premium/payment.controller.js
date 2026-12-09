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

@Controller('api/payments')
@Dependencies(PaymentService)
export class PaymentController {
  constructor(paymentService) {
    this.paymentService = paymentService;
  }

  @Post('create')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createPayment(body, req) {
    const { userId } = requireAuth(req);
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
   * Public VNPay IPN callback (authenticated strictly via HMAC-SHA512 signature).
   * Supports both GET query parameters (official VNPay IPN spec) and POST body.
   */
  @Get('vnpay/ipn')
  @Bind(Query())
  @HttpCode(HttpStatus.OK)
  async vnpayIpnGet(queryParams) {
    return this.paymentService.handleVnpayIpn(queryParams || {});
  }

  @Post('vnpay/ipn')
  @Bind(Body(), Query())
  @HttpCode(HttpStatus.OK)
  async vnpayIpnPost(body, queryParams) {
    const payload =
      body && Object.keys(body).length > 0 ? body : queryParams || {};
    return this.paymentService.handleVnpayIpn(payload);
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
   * Public Bank Transfer / VietQR webhook (authenticated strictly via HMAC-SHA256 signature).
   */
  @Post('bank-transfer/webhook')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async bankWebhook(body, req) {
    const signatureHeader =
      req?.headers?.['x-webhook-signature'] ||
      req?.headers?.['x-signature'] ||
      null;
    return this.paymentService.handleBankWebhook(body || {}, signatureHeader);
  }
}
