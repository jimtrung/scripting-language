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
import { FamilyService } from './family.service';
import { requireRole } from '../auth/jwt-auth.guard';

@Controller('api/admin')
@Dependencies(SubscriptionService, PaymentService, FamilyService)
export class AdminPremiumController {
  constructor(subscriptionService, paymentService, familyService) {
    this.subscriptionService = subscriptionService;
    this.paymentService = paymentService;
    this.familyService = familyService;
  }

  @Get('plans')
  @Bind(Req())
  async getAllPlans(req) {
    await requireRole(req, ['admin']);
    return this.subscriptionService.getPlans(true);
  }

  @Post('plans')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createPlan(body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.subscriptionService.createPlan(body, actor);
  }

  @Put('plans/:id')
  @Bind(Param('id'), Body(), Req())
  async updatePlan(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.subscriptionService.updatePlan(id, body || {}, actor);
  }

  @Get('subscriptions')
  @Bind(Query('search'), Query('status'), Req())
  async listSubscriptions(search, status, req) {
    await requireRole(req, ['admin']);
    return this.subscriptionService.listAllSubscriptions({
      search: search || '',
      status: status || '',
    });
  }

  @Post('subscriptions/:id/suspend')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async suspendSubscription(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.subscriptionService.suspendSubscription(id, actor, body?.reason);
  }

  @Post('subscriptions/:id/reactivate')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async reactivateSubscription(id, req) {
    const actor = await requireRole(req, ['admin']);
    return this.subscriptionService.reactivateSubscriptionAdmin(id, actor);
  }

  @Get('payments')
  @Bind(Query('page'), Query('pageSize'), Query('status'), Query('provider'), Query('sort'), Req())
  async listPayments(page, pageSize, status, provider, sort, req) {
    await requireRole(req, ['admin']);
    return this.paymentService.getPaymentHistory(null, {
      page,
      pageSize,
      status,
      provider,
      sort,
    });
  }

  @Post('payments/:id/reconcile')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async reconcilePayment(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.paymentService.reconcileBankTransfer(id, actor, body || {});
  }

  @Post('payments/:id/refund')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async refundPayment(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.paymentService.refundPayment(id, actor, body || {});
  }

  @Get('families')
  @Bind(Req())
  async listFamilies(req) {
    await requireRole(req, ['admin']);
    return this.familyService.listAllFamilies();
  }
}
