import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
import { requireAuth } from '../auth/jwt-auth.guard';

@Controller('api/subscriptions')
@Dependencies(SubscriptionService)
export class SubscriptionController {
  constructor(subscriptionService) {
    this.subscriptionService = subscriptionService;
  }

  @Get('plans')
  async getPlans() {
    return this.subscriptionService.getPlans(false);
  }

  @Get('me')
  @Bind(Req())
  async getMySubscription(req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.getMySubscription(userId);
  }

  @Get('history')
  @Bind(Req())
  async getHistory(req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.getHistory(userId);
  }

  @Post('checkout')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async checkout(body, req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.checkout(userId, body || {});
  }

  @Post('upgrade')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async upgrade(body, req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.upgrade(userId, body || {});
  }

  @Post('downgrade')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async downgrade(body, req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.downgrade(userId, body || {});
  }

  @Post('cancel')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async cancel(body, req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.cancel(userId, body || {});
  }

  @Post('reactivate')
  @Bind(Req())
  @HttpCode(HttpStatus.OK)
  async reactivate(req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.reactivate(userId);
  }

  @Post('renew')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async renew(body, req) {
    const { userId } = requireAuth(req);
    return this.subscriptionService.renew(userId, body || {});
  }
}
