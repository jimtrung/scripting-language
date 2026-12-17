import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Patch,
  Param,
  Query,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { requireAuth, requireRole } from '../auth/jwt-auth.guard';
import { RbacService } from '../auth/rbac.service';
import { PERMISSIONS, PERMISSION_CATALOG } from '../auth/permissions';
import { getClientIp } from '../security/security-logger';
import { ModerationService } from './moderation.service';
import { AdminRbacService } from './admin-rbac.service';
import { AdminService } from '../admin/admin.service';

function reqMeta(req) {
  return {
    ipAddress: getClientIp(req),
    requestId: req?.requestId || null,
  };
}

@Controller('api/rbac')
@Dependencies(RbacService)
export class RbacMeController {
  constructor(rbacService) {
    this.rbacService = rbacService || new RbacService();
  }

  @Get('me')
  @Bind(Req())
  async getMyPermissions(req) {
    const { userId, role } = requireAuth(req);
    const effective = await this.rbacService.getEffectivePermissions(userId, role);
    return {
      user_id: userId,
      role: effective.role,
      is_suspended: effective.isSuspended,
      permissions: effective.permissions,
      catalog: PERMISSION_CATALOG,
    };
  }
}

@Controller('api/moderator')
@Dependencies(ModerationService, RbacService, AdminService)
export class ModerationController {
  constructor(moderationService, rbacService, adminService) {
    this.moderationService = moderationService;
    this.rbacService = rbacService || new RbacService();
    this.adminService = adminService;
  }

  @Get('overview')
  @Bind(Req())
  async getOverview(req) {
    const actor = await this.rbacService.requirePermission(
      req,
      PERMISSIONS.DASHBOARD_MODERATION_READ,
    );
    return this.moderationService.getOverview(actor);
  }

  // ---- Reports ----
  @Get('reports')
  @Bind(Query(), Req())
  async listReports(query, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.REPORTS_READ);
    return this.moderationService.listReports(actor, query || {});
  }

  @Get('reports/:id')
  @Bind(Param('id'), Req())
  async getReportDetail(id, req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.REPORTS_READ);
    return this.moderationService.getReportDetail(id);
  }

  @Post('reports/:id/assign')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async assignReportToSelf(id, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.REPORTS_REVIEW);
    return this.moderationService.assignReportToSelf(actor, id, reqMeta(req));
  }

  @Patch('reports/:id/status')
  @Bind(Param('id'), Body(), Req())
  async updateReportStatus(id, body, req) {
    const nextStatus = String(body?.status || '').toUpperCase();
    const requiredPerm =
      nextStatus === 'RESOLVED'
        ? PERMISSIONS.REPORTS_RESOLVE
        : nextStatus === 'DISMISSED' || nextStatus === 'REJECTED'
          ? PERMISSIONS.REPORTS_DISMISS
          : PERMISSIONS.REPORTS_REVIEW;
    const actor = await this.rbacService.requirePermission(req, requiredPerm);
    return this.moderationService.updateReportStatus(actor, id, body || {}, reqMeta(req));
  }

  @Post('reports/:id/notes')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async addReportNote(id, body, req) {
    const actor = await this.rbacService.requirePermission(
      req,
      PERMISSIONS.REPORTS_NOTES_CREATE,
    );
    return this.moderationService.addReportNote(
      actor,
      id,
      body?.note || body?.internalNote || '',
      reqMeta(req),
    );
  }

  @Post('reports/:id/escalate')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async escalateReport(id, body, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.REPORTS_ESCALATE);
    return this.moderationService.escalateReport(actor, id, body?.reason || '', reqMeta(req));
  }

  // ---- Tracks ----
  @Get('tracks')
  @Bind(Query(), Req())
  async listTracks(query, req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.TRACKS_READ);
    return this.moderationService.listTracks(query || {});
  }

  @Get('tracks/:id')
  @Bind(Param('id'), Req())
  async getTrackDetail(id, req) {
    await this.rbacService.requirePermission(req, [
      PERMISSIONS.TRACKS_READ,
      PERMISSIONS.TRACKS_REVIEW,
    ], { mode: 'any' });
    return this.moderationService.getTrackReviewDetail(id);
  }

  @Post('tracks/:id/review')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async reviewTrack(id, body, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.TRACKS_READ);
    return this.moderationService.reviewTrack(actor, id, body || {}, reqMeta(req));
  }

  // ---- Playlists (Public only) ----
  @Get('playlists')
  @Bind(Query(), Req())
  async listPlaylists(query, req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.PLAYLISTS_READ);
    return this.moderationService.listPublicPlaylists(query || {});
  }

  @Post('playlists/:id/moderate')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async moderatePlaylist(id, body, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.PLAYLISTS_MODERATE);
    return this.moderationService.moderatePlaylist(actor, id, body || {}, reqMeta(req));
  }

  // ---- Artist Verification ----
  @Get('artist-applications')
  @Bind(Query('status'), Req())
  async listArtistApplications(status, req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.ARTISTS_VERIFICATION_READ);
    return this.adminService.getArtistApplications(status);
  }

  @Post('artist-applications/:id/review')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async reviewArtistApplication(id, body, req) {
    const act = String(body?.action || '').toLowerCase().trim();
    const perm =
      act === 'approve' || act === 'approved'
        ? PERMISSIONS.ARTISTS_VERIFICATION_APPROVE
        : PERMISSIONS.ARTISTS_VERIFICATION_REJECT;
    const actor = await this.rbacService.requirePermission(req, perm);
    return this.adminService.reviewArtistApplication(id, actor.userId, body || {});
  }

  // ---- User Safety ----
  @Get('users')
  @Bind(Query(), Req())
  async listUsers(query, req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.USERS_READ);
    return this.moderationService.listUsers(query || {});
  }

  @Get('users/:id/violations')
  @Bind(Param('id'), Req())
  async getUserViolations(id, req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.USERS_VIOLATIONS_READ);
    return this.moderationService.getUserViolations(id);
  }

  @Post('users/:id/warn')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async warnUser(id, body, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.USERS_WARN);
    return this.moderationService.warnUser(actor, id, body?.reason || '', reqMeta(req));
  }

  @Post('users/:id/suspend')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async suspendUser(id, body, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.USERS_SUSPEND);
    return this.moderationService.suspendUser(actor, id, body?.reason || '', reqMeta(req));
  }

  @Post('users/:id/restore')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async restoreUser(id, body, req) {
    const actor = await this.rbacService.requirePermission(req, PERMISSIONS.USERS_RESTORE);
    return this.moderationService.restoreUser(actor, id, body?.reason || '', reqMeta(req));
  }

  // ---- Activity & Analytics ----
  @Get('history')
  @Bind(Query(), Req())
  async getPersonalHistory(query, req) {
    const actor = await this.rbacService.requirePermission(
      req,
      PERMISSIONS.AUDIT_MODERATION_READ,
    );
    return this.moderationService.getPersonalHistory(actor, query || {});
  }

  @Get('analytics')
  @Bind(Req())
  async getAnalytics(req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.ANALYTICS_MODERATION_READ);
    return this.moderationService.getModerationAnalytics();
  }
}

@Controller('api/admin/moderators')
@Dependencies(AdminRbacService)
export class AdminRbacController {
  constructor(adminRbacService) {
    this.adminRbacService = adminRbacService;
  }

  @Get('permissions-catalog')
  @Bind(Req())
  async getPermissionsCatalog(req) {
    await requireRole(req, ['admin']);
    return this.adminRbacService.getPermissionsCatalog();
  }

  @Get()
  @Bind(Req())
  async listModerators(req) {
    await requireRole(req, ['admin']);
    return this.adminRbacService.listModerators();
  }

  @Post('assign')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async assignModerator(body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.adminRbacService.assignModeratorRole(
      actor,
      body?.userId || body?.user_id,
      reqMeta(req),
    );
  }

  @Post(':userId/revoke')
  @Bind(Param('userId'), Req())
  @HttpCode(HttpStatus.OK)
  async revokeModerator(userId, req) {
    const actor = await requireRole(req, ['admin']);
    return this.adminRbacService.revokeModeratorRole(actor, userId, reqMeta(req));
  }

  @Get(':userId/permissions')
  @Bind(Param('userId'), Req())
  async getModeratorPermissions(userId, req) {
    await requireRole(req, ['admin']);
    return this.adminRbacService.getModeratorPermissions(userId);
  }

  @Put(':userId/permissions')
  @Bind(Param('userId'), Body(), Req())
  async updateModeratorPermissions(userId, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.adminRbacService.updateModeratorPermissions(
      actor,
      userId,
      body || {},
      reqMeta(req),
    );
  }

  @Post(':userId/suspend')
  @Bind(Param('userId'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async suspendModerator(userId, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.adminRbacService.suspendModerator(
      actor,
      userId,
      body?.reason || '',
      reqMeta(req),
    );
  }

  @Post(':userId/restore')
  @Bind(Param('userId'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async restoreModerator(userId, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.adminRbacService.restoreModerator(
      actor,
      userId,
      body?.reason || '',
      reqMeta(req),
    );
  }

  @Get(':userId/activity')
  @Bind(Param('userId'), Query(), Req())
  async getModeratorActivity(userId, query, req) {
    await requireRole(req, ['admin']);
    return this.adminRbacService.getModeratorActivity(userId, query || {});
  }
}
