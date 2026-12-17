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
  Query,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  HttpException,
} from '@nestjs/common';
import { AdminService } from './admin.service';
import { AdminAnalyticsService } from './admin-analytics.service';
import { requireRole } from '../auth/jwt-auth.guard';
import { logSecurityEvent, getClientIp } from '../security/security-logger';

@Controller('admin')
@Dependencies(AdminService, AdminAnalyticsService)
export class AdminController {
  constructor(adminService, adminAnalyticsService) {
    this.adminService = adminService;
    this.analyticsService = adminAnalyticsService || new AdminAnalyticsService();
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
  @Bind(Query(), Req())
  async getAnalyticsOverview(queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getOverview(queryParams || {});
  }

  @Get('analytics/streams')
  @Bind(Query(), Req())
  async getAnalyticsStreams(queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getStreamsAnalytics(queryParams || {});
  }

  @Get('analytics/listeners')
  @Bind(Query(), Req())
  async getAnalyticsListeners(queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getListenersAnalytics(queryParams || {});
  }

  @Get('analytics/genres')
  @Bind(Query(), Req())
  async getAnalyticsGenres(queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getGenresAnalytics(queryParams || {});
  }

  @Get('tracks')
  @Bind(Query(), Req())
  async getTracksAnalytics(queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getTracksAnalytics(queryParams || {});
  }

  @Get('tracks/:id/analytics')
  @Bind(Param('id'), Query(), Req())
  async getTrackDetailAnalytics(id, queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getTrackDetailAnalytics(id, queryParams || {});
  }

  @Patch('tracks/:id')
  @Bind(Param('id'), Body(), Req())
  async updateTrackMetadata(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const ip = getClientIp(req);
    const result = await this.analyticsService.updateTrackMetadata(id, body || {}, actor, ip);
    logSecurityEvent('admin_track_updated', { actorId: actor.userId, targetTrackId: id, ip });
    return result;
  }

  @Get('playlists')
  @Bind(Query(), Req())
  async getPlaylistsAnalytics(queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getPlaylistsAnalytics(queryParams || {});
  }

  @Get('playlists/:id/analytics')
  @Bind(Param('id'), Query(), Req())
  async getPlaylistDetailAnalytics(id, queryParams, req) {
    const actor = await requireRole(req, ['admin']);
    return this.analyticsService.getPlaylistDetailAnalytics(id, actor.userId, queryParams || {});
  }

  @Patch('playlists/:id')
  @Bind(Param('id'), Body(), Req())
  async updatePlaylistAdmin(id, body, req) {
    const actor = await requireRole(req, ['admin', 'moderator']);
    const ip = getClientIp(req);
    const result = await this.analyticsService.updatePlaylistAdmin(id, body || {}, actor, ip);
    logSecurityEvent('admin_playlist_moderated', { actorId: actor.userId, targetPlaylistId: id, ip });
    return result;
  }

  @Delete('playlists/:id')
  @Bind(Param('id'), Req())
  async deletePlaylistAdmin(id, req) {
    const actor = await requireRole(req, ['admin']);
    const ip = getClientIp(req);
    const result = await this.analyticsService.removePlaylistAdmin(id, actor, ip);
    logSecurityEvent('admin_playlist_removed', { actorId: actor.userId, targetPlaylistId: id, ip });
    return result;
  }

  @Get('artists/:id/analytics')
  @Bind(Param('id'), Query(), Req())
  async getArtistDetailAnalytics(id, queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getArtistDetailAnalytics(id, queryParams || {});
  }

  @Get('audit-logs')
  @Bind(Query(), Req())
  async getAuditLogs(queryParams, req) {
    await requireRole(req, ['admin']);
    return this.analyticsService.getAuditLogs(queryParams || {});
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
    await this.analyticsService.recordAuditLog({
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'user_deleted',
      targetType: 'user',
      targetId: id,
      ipAddress: getClientIp(req),
    });
    return result;
  }

  @Put('users/:id')
  @Bind(Param('id'), Body(), Req())
  async updateUserRole(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.updateUserRole(id, body || {}, {
      actorId: actor.userId,
    });
    logSecurityEvent('admin_user_role_updated', {
      actorId: actor.userId,
      targetUserId: id,
      previousRole: result?.previous_role,
      newRole: result?.role ?? body?.role,
      ip: getClientIp(req),
    });
    await this.analyticsService
      .recordAuditLog({
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'user_updated',
        targetType: 'user',
        targetId: id,
        details: {
          previousRole: result?.previous_role,
          role: result?.role ?? body?.role,
          isVerified: body?.isVerified ?? body?.is_verified,
        },
        ipAddress: getClientIp(req),
      })
      .catch(() => {});
    return result;
  }

  @Patch('users/:id/status')
  @Bind(Param('id'), Body(), Req())
  async updateUserStatus(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.adminService.updateUserRole(id, body || {}, {
      actorId: actor.userId,
    });
    logSecurityEvent('admin_user_status_updated', {
      actorId: actor.userId,
      targetUserId: id,
      ip: getClientIp(req),
    });
    await this.analyticsService
      .recordAuditLog({
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'user_status_updated',
        targetType: 'user',
        targetId: id,
        details: body || {},
        ipAddress: getClientIp(req),
      })
      .catch(() => {});
    return result;
  }

  @Post('users/:id/grant-premium')
  @Bind(Param('id'), Body(), Req())
  async grantUserPremium(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const billingInterval =
      body?.billingInterval || body?.billing_interval || 'monthly';
    const result = await this.adminService.grantUserPremium(id, {
      billingInterval,
      actorId: actor.userId,
    });
    logSecurityEvent('admin_user_premium_granted', {
      actorId: actor.userId,
      targetUserId: id,
      billingInterval,
      ip: getClientIp(req),
    });
    await this.analyticsService
      .recordAuditLog({
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'USER_PREMIUM_GRANTED',
        targetType: 'user',
        targetId: id,
        details: { billingInterval },
        ipAddress: getClientIp(req),
      })
      .catch(() => {});
    return result;
  }

  @Post('users/:id/revoke-premium')
  @Bind(Param('id'), Body(), Req())
  async revokeUserPremium(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    const reason = body?.reason || '';
    const result = await this.adminService.revokeUserPremium(id, {
      reason,
      actorId: actor.userId,
    });
    logSecurityEvent('admin_user_premium_revoked', {
      actorId: actor.userId,
      targetUserId: id,
      reason,
      ip: getClientIp(req),
    });
    await this.analyticsService
      .recordAuditLog({
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'USER_PREMIUM_REVOKED',
        targetType: 'user',
        targetId: id,
        details: { reason },
        ipAddress: getClientIp(req),
      })
      .catch(() => {});
    return result;
  }

  @Patch('users/:id/role')
  @Bind(Param('id'), Body(), Req())
  async patchUserRole(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    if (!body?.role) {
      throw new HttpException('Role is required', HttpStatus.BAD_REQUEST);
    }
    const result = await this.adminService.updateUserRole(
      id,
      { role: body.role },
      { actorId: actor.userId },
    );
    logSecurityEvent('admin_user_role_updated', {
      actorId: actor.userId,
      targetUserId: id,
      previousRole: result?.previous_role,
      newRole: result?.role ?? body?.role,
      ip: getClientIp(req),
    });
    await this.analyticsService
      .recordAuditLog({
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'user_role_updated',
        targetType: 'user',
        targetId: id,
        details: {
          previousRole: result?.previous_role,
          role: result?.role ?? body?.role,
        },
        ipAddress: getClientIp(req),
      })
      .catch(() => {});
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
    await this.analyticsService.recordAuditLog({
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'artist_deleted',
      targetType: 'artist',
      targetId: id,
      ipAddress: getClientIp(req),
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
    await this.analyticsService.recordAuditLog({
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'track_deleted',
      targetType: 'track',
      targetId: id,
      ipAddress: getClientIp(req),
    });
    return result;
  }

  @Get('moderation/queue')
  @Bind(Req())
  async getModerationQueue(req) {
    await requireRole(req, ['admin', 'moderator']);
    return this.adminService.getModerationQueue();
  }

  @Post('moderation/action')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async handleModerationAction(body, req) {
    const actor = await requireRole(req, ['admin', 'moderator']);
    const result = await this.adminService.handleModerationAction(body || {});
    logSecurityEvent('admin_moderation_action', {
      actorId: actor.userId,
      actorRole: actor.role,
      action: body?.action,
      targetId: body?.id,
      ip: getClientIp(req),
    });
    await this.analyticsService
      .recordAuditLog({
        actorId: actor.userId,
        actorRole: actor.role,
        action: `moderation_${String(body?.action || 'action').toLowerCase()}`,
        targetType: body?.targetType || 'moderation',
        targetId: body?.id || null,
        details: { action: body?.action, reason: body?.reason || null },
        ipAddress: getClientIp(req),
      })
      .catch(() => {});
    return result;
  }

  @Get('artist-applications')
  @Bind(Query('status'), Req())
  async getArtistApplications(status, req) {
    await requireRole(req, ['admin', 'moderator']);
    return this.adminService.getArtistApplications(status);
  }

  @Post('artist-applications/:id/review')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async reviewArtistApplication(id, body, req) {
    const actor = await requireRole(req, ['admin', 'moderator']);
    const result = await this.adminService.reviewArtistApplication(
      id,
      actor.userId,
      body || {},
    );
    logSecurityEvent('artist_application_reviewed', {
      actorId: actor.userId,
      actorRole: actor.role,
      applicationId: id,
      action: body?.action,
      ip: getClientIp(req),
    });
    await this.analyticsService
      .recordAuditLog({
        actorId: actor.userId,
        actorRole: actor.role,
        action: `artist_application_${String(body?.action || 'reviewed').toLowerCase()}`,
        targetType: 'artist_application',
        targetId: id,
        details: { action: body?.action, notes: body?.notes || null },
        ipAddress: getClientIp(req),
      })
      .catch(() => {});
    return result;
  }

  @Get('catalog')
  @Bind(Req())
  async getCatalog(req) {
    await requireRole(req, ['admin']);
    return this.adminService.getCatalog();
  }
}
