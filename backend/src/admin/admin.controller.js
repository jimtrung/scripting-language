import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  HttpException,
} from '@nestjs/common';
import { AdminService } from './admin.service';
import { requireRole } from '../auth/jwt-auth.guard';
import { logSecurityEvent, getClientIp } from '../security/security-logger';

@Controller('admin')
@Dependencies(AdminService)
export class AdminController {
  constructor(adminService) {
    this.adminService = adminService;
  }

  @Post('auth/login')
  @HttpCode(HttpStatus.NOT_IMPLEMENTED)
  async login() {
    throw new HttpException(
      'Use /auth/signin with an administrator account',
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  @Post('auth/logout')
  @Bind(Req())
  @HttpCode(HttpStatus.OK)
  async logout(req) {
    await requireRole(req, ['admin']);
    return { message: 'Admin logged out' };
  }

  @Get('stats')
  @Bind(Req())
  async getStats(req) {
    await requireRole(req, ['admin']);
    return this.adminService.getStats();
  }

  @Get('analytics/overview')
  @Bind(Req())
  async getAnalyticsOverview(req) {
    await requireRole(req, ['admin']);
    return this.adminService.getStats();
  }

  @Get('users')
  @Bind(Req())
  async getUsers(req) {
    await requireRole(req, ['admin']);
    return this.adminService.getUsers();
  }

  @Get('artists')
  @Bind(Req())
  async getArtists(req) {
    await requireRole(req, ['admin']);
    return this.adminService.getArtists();
  }

  @Delete('users/:id')
  @Bind(Param('id'), Req())
  async deleteUser(id, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.deleteUser(id);
    logSecurityEvent('admin_user_deleted', {
      actorId: actor.userId,
      targetUserId: id,
      ip: getClientIp(req),
    });
    return result;
  }

  @Put('users/:id')
  @Bind(Param('id'), Body(), Req())
  async updateUserRole(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.updateUserRole(id, body || {});
    logSecurityEvent('admin_user_role_updated', {
      actorId: actor.userId,
      targetUserId: id,
      newRole: body?.role,
      ip: getClientIp(req),
    });
    return result;
  }

  @Patch('users/:id/status')
  @Bind(Param('id'), Body(), Req())
  async updateUserStatus(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.updateUserRole(id, body || {});
    logSecurityEvent('admin_user_status_updated', {
      actorId: actor.userId,
      targetUserId: id,
      ip: getClientIp(req),
    });
    return result;
  }

  @Patch('users/:id/role')
  @Bind(Param('id'), Body(), Req())
  async patchUserRole(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.updateUserRole(id, body || {});
    logSecurityEvent('admin_user_role_updated', {
      actorId: actor.userId,
      targetUserId: id,
      newRole: body?.role,
      ip: getClientIp(req),
    });
    return result;
  }

  @Delete('artists/:id')
  @Bind(Param('id'), Req())
  async deleteArtist(id, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.deleteArtist(id);
    logSecurityEvent('admin_artist_deleted', {
      actorId: actor.userId,
      targetArtistId: id,
      ip: getClientIp(req),
    });
    return result;
  }

  @Delete('tracks/:id')
  @Bind(Param('id'), Req())
  async deleteTrack(id, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.deleteTrack(id);
    logSecurityEvent('admin_track_deleted', {
      actorId: actor.userId,
      targetTrackId: id,
      ip: getClientIp(req),
    });
    return result;
  }

  @Get('moderation/queue')
  @Bind(Req())
  async getModerationQueue(req) {
    await requireRole(req, ['admin']);
    return this.adminService.getModerationQueue();
  }

  @Post('moderation/action')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async handleModerationAction(body, req) {
    const actor = await requireRole(req, ['admin']);
    logSecurityEvent('admin_moderation_action', {
      actorId: actor.userId,
      action: body?.action,
      targetId: body?.id,
      ip: getClientIp(req),
    });
    return this.adminService.handleModerationAction(body || {});
  }

  @Get('catalog')
  @Bind(Req())
  async getCatalog(req) {
    await requireRole(req, ['admin']);
    return this.adminService.getCatalog();
  }
}
