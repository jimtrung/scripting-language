import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Param,
  Query,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
import { PaymentService } from './payment.service';
import { requireRole } from '../auth/jwt-auth.guard';

@Controller('api/admin')
@Dependencies(SubscriptionService, PaymentService)
export class AdminPremiumController {
  constructor(subscriptionService, paymentService) {
    this.subscriptionService = subscriptionService;
    this.paymentService = paymentService;
  }

  @Get('plans')
  @Bind(Req())
  async getAllPlans(req) {
    await requireRole(req, ['admin']);
    return this.subscriptionService.getPlans(true);
  }

  @Put('plans/:id')
  @Bind(Param('id'), Body(), Req())
  async updatePlan(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.subscriptionService.updatePlan(id, body || {}, actor);
  }

  @Get('subscriptions')
  @Bind(Query('search'), Query('status'), Query('page'), Query('pageSize'), Req())
  async listSubscriptions(search, status, page, pageSize, req) {
    await requireRole(req, ['admin']);
    return this.subscriptionService.listAllSubscriptions({ search, status, page, pageSize });
  }

  @Post('subscriptions/:id/suspend')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async suspendSubscription(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.subscriptionService.suspendSubscription(id, body?.reason || '', actor);
  }

  @Post('subscriptions/:id/reactivate')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async reactivateSubscription(id, req) {
    const actor = await requireRole(req, ['admin']);
    return this.subscriptionService.reactivateSubscriptionAdmin(id, actor);
  }

  @Get('payments')
  @Bind(Query('status'), Query('provider'), Query('page'), Query('pageSize'), Req())
  async listPayments(status, provider, page, pageSize, req) {
    await requireRole(req, ['admin']);
    const result = await this.paymentService.getPaymentHistory(null, {
      status,
      provider,
      page,
      pageSize,
    });
    return result.items;
  }

  @Post('payments/:id/reconcile')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async reconcilePayment(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.paymentService.reconcileBankTransfer(id, actor, {
      providerTransId: body?.providerTransId || null,
      note: body?.notes || body?.note || '',
      paidAt: body?.paid_at || body?.paidAt || null,
    });
  }

  @Post('payments/:id/refund')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async refundPayment(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.paymentService.refundPayment(id, actor, {
      amount: body?.amount,
      reason: body?.reason || '',
    });
  }
}
