import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  Req,
  Res,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { DiscountService } from './discount.service';
import { requireAuth, requireRole } from '../auth/jwt-auth.guard';
import { getClientIp } from '../security/security-logger';

@Controller('api/admin/discounts')
@Dependencies(DiscountService)
export class AdminDiscountController {
  constructor(discountService) {
    this.discountService = discountService;
  }

  @Get()
  @Bind(Query('search'), Query('status'), Query('type'), Query('page'), Query('pageSize'), Req())
  async list(search, status, type, page, pageSize, req) {
    await requireRole(req, ['admin']);
    return this.discountService.listDiscounts({ search, status, type, page, pageSize });
  }

  @Get('analytics')
  @Bind(Req())
  async getAnalytics(req) {
    await requireRole(req, ['admin']);
    return this.discountService.getDiscountAnalytics();
  }

  @Get('export')
  @Bind(Req(), Res())
  async exportCsv(req, res) {
    await requireRole(req, ['admin']);
    const csv = await this.discountService.exportDiscountsCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="resonance-discounts-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    return res.status(200).send(csv);
  }

  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async create(body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.discountService.createDiscount(body || {}, actor, getClientIp(req));
  }

  @Post('bulk')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async bulkGenerate(body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.discountService.bulkGenerateDiscounts(body || {}, actor, getClientIp(req));
  }

  @Get(':id')
  @Bind(Param('id'), Req())
  async getById(id, req) {
    await requireRole(req, ['admin']);
    return this.discountService.getDiscountById(id);
  }

  @Patch(':id')
  @Bind(Param('id'), Body(), Req())
  async update(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.discountService.updateDiscount(id, body || {}, actor, getClientIp(req));
  }

  @Delete(':id')
  @Bind(Param('id'), Req())
  async remove(id, req) {
    const actor = await requireRole(req, ['admin']);
    return this.discountService.deleteOrArchiveDiscount(id, actor, getClientIp(req));
  }

  @Get(':id/redemptions')
  @Bind(Param('id'), Query('page'), Query('pageSize'), Query('status'), Req())
  async getRedemptions(id, page, pageSize, status, req) {
    await requireRole(req, ['admin']);
    return this.discountService.getDiscountRedemptions(id, { page, pageSize, status });
  }
}

@Controller('api/discounts')
@Dependencies(DiscountService)
export class DiscountController {
  constructor(discountService) {
    this.discountService = discountService;
  }

  @Post('validate')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async validate(body, req) {
    const { userId } = requireAuth(req);
    return this.discountService.validateDiscountForUser({
      code: body?.code,
      userId,
      billingInterval: body?.billingInterval || body?.billing_interval || 'monthly',
      planCode: body?.planCode || body?.plan_code || null,
    });
  }

  @Get('available')
  @Bind(Query('billingInterval'), Query('billing_interval'), Req())
  async available(billingInterval, billingIntervalSnake, req) {
    const { userId } = requireAuth(req);
    return this.discountService.listAvailableDiscountsForUser(userId, {
      billingInterval: billingInterval || billingIntervalSnake || 'monthly',
    });
  }
}
