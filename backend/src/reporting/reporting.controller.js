import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Patch,
  Req,
  Param,
  Query,
  Body,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import { requireAuth } from '../auth/jwt-auth.guard';
import { RbacService } from '../auth/rbac.service';
import { PERMISSIONS } from '../auth/permissions';
import { getClientIp } from '../security/security-logger';
import { CaptchaService } from '../security/captcha.service';
import { ReportingService } from './reporting.service';

@Controller('api')
@Dependencies(ReportingService, CaptchaService)
export class ReportingController {
  constructor(reportingService, captchaService) {
    this.reportingService = reportingService;
    this.captchaService = captchaService || new CaptchaService();
    this.rbacService = new RbacService();
  }

  // ---- User APIs ----

  @Post('tracks/:trackId/reports')
  @Bind(Req(), Param('trackId'), Body())
  @HttpCode(HttpStatus.CREATED)
  async submitTrackReport(req, trackId, body) {
    const { userId } = requireAuth(req);
    const remoteIp = getClientIp(req);
    await this.captchaService.enforceConditional(
      'track_report',
      `user:${userId}`,
      this.captchaService.extractToken(req, body),
      { remoteIp, expectedAction: 'track_report', threshold: 3, windowSec: 300 },
    );
    return this.reportingService.submitReport(userId, trackId, body || {});
  }

  @Get('users/me/reports')
  @Bind(Req())
  async getMyReports(req) {
    const { userId } = requireAuth(req);
    return this.reportingService.listUserReports(userId);
  }

  // ---- Admin APIs ----

  @Get('admin/music-reports/analytics')
  @Bind(Req())
  async getAdminAnalytics(req) {
    await this.rbacService.requirePermission(req, PERMISSIONS.ANALYTICS_MODERATION_READ);
    return this.reportingService.getAdminAnalytics();
  }

  @Get('admin/music-reports')
  @Bind(Req(), Query())
  async listAdminReports(req, query) {
    await this.rbacService.requirePermission(req, PERMISSIONS.REPORTS_READ);
    return this.reportingService.listAdminReports(query || {});
  }

  @Get('admin/music-reports/:id')
  @Bind(Req(), Param('id'))
  async getAdminReportDetail(req, id) {
    await this.rbacService.requirePermission(req, PERMISSIONS.REPORTS_READ);
    return this.reportingService.getAdminReportDetail(id);
  }

  @Patch('admin/music-reports/:id/status')
  @Bind(Req(), Param('id'), Body())
  async updateReportStatus(req, id, body) {
    const st = String(body?.status || '').toUpperCase();
    const perm =
      st === 'RESOLVED'
        ? PERMISSIONS.REPORTS_RESOLVE
        : st === 'DISMISSED' || st === 'REJECTED'
          ? PERMISSIONS.REPORTS_DISMISS
          : PERMISSIONS.REPORTS_REVIEW;
    const actor = await this.rbacService.requirePermission(req, perm);
    return this.reportingService.updateReportStatus(
      actor,
      id,
      body || {},
      getClientIp(req),
    );
  }

  @Post('admin/music-reports/:id/notes')
  @Bind(Req(), Param('id'), Body())
  async addInternalNote(req, id, body) {
    const actor = await this.rbacService.requirePermission(
      req,
      PERMISSIONS.REPORTS_NOTES_CREATE,
    );
    return this.reportingService.addInternalNote(
      actor,
      id,
      body?.note || body?.internalNote,
      getClientIp(req),
    );
  }

  @Post('admin/music-reports/:id/actions')
  @Bind(Req(), Param('id'), Body())
  async executeModerationAction(req, id, body) {
    const act = String(body?.actionType || body?.action || '').toUpperCase();
    const permMap = {
      DISABLE_TRACK: PERMISSIONS.TRACKS_DISABLE,
      RESTORE_TRACK: PERMISSIONS.TRACKS_RESTORE,
      REQUEST_INFO: PERMISSIONS.TRACKS_REQUEST_CHANGES,
      DISMISS_DUPLICATE: PERMISSIONS.REPORTS_DISMISS,
      RESOLVE: PERMISSIONS.REPORTS_RESOLVE,
      REJECT: PERMISSIONS.REPORTS_DISMISS,
    };
    // Permanent/destructive REMOVE_TRACK is restricted to Admin only
    if (act === 'REMOVE_TRACK') {
      const actor = await this.rbacService.requirePermission(req, PERMISSIONS.REPORTS_RESOLVE);
      if (actor.role !== 'admin') {
        throw new ForbiddenException('Only administrators may permanently remove tracks');
      }
      return this.reportingService.executeModerationAction(actor, id, body || {}, getClientIp(req));
    }
    const actor = await this.rbacService.requirePermission(
      req,
      permMap[act] || PERMISSIONS.REPORTS_REVIEW,
    );
    return this.reportingService.executeModerationAction(
      actor,
      id,
      body || {},
      getClientIp(req),
    );
  }

  // ---- Artist APIs ----

  @Get('artist/reports')
  @Bind(Req())
  async listArtistReports(req) {
    const { userId } = requireAuth(req);
    return this.reportingService.listArtistReports(userId);
  }

  @Get('artist/reports/:id')
  @Bind(Req(), Param('id'))
  async getArtistReportDetail(req, id) {
    const { userId } = requireAuth(req);
    return this.reportingService.getArtistReportDetail(userId, id);
  }

  @Post('artist/reports/notifications/:id/read')
  @Bind(Req(), Param('id'))
  async markArtistNotificationRead(req, id) {
    const { userId } = requireAuth(req);
    return this.reportingService.markArtistNotificationRead(userId, id);
  }
}
