import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { sequelize } from '../database/orm';
import {
  User,
  Playlist,
  Track,
  TrackModeration,
  MusicReport,
  MusicReportAction,
  RolePermission,
  UserPermission,
  UserViolation,
  UserSession,
  AdminAuditLog,
  ArtistNotification,
} from '../database/models';
import { RbacService } from '../auth/rbac.service';
import { PERMISSIONS } from '../auth/permissions';
import { ModerationService } from './moderation.service';
import { AdminRbacService } from './admin-rbac.service';
import { ModerationController, AdminRbacController } from './moderation.controller';
import { AdminPremiumController } from '../premium/admin-premium.controller';
import { AdminDiscountController } from '../premium/discount.controller';
import { BackupController } from '../security/backup.controller';
import { MediaController } from '../storage/media.controller';
import { AdminController } from '../admin/admin.controller';
import { ReportingController } from '../reporting/reporting.controller';
import { getJwtSecret, getJwtIssuer, getJwtAudience } from '../auth/jwt-auth.guard';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const MOD_ID = '22222222-2222-4222-8222-222222222222';
const LISTENER_ID = '33333333-3333-4333-8333-333333333333';
const TRACK_ID = '44444444-4444-4444-8444-444444444444';
const REPORT_ID = '55555555-5555-4555-8555-555555555555';
const PLAYLIST_ID = '66666666-6666-4666-8666-666666666666';

function makeAuthReq(userId, role) {
  const token = jwt.sign({ sub: userId, role }, getJwtSecret(), {
    algorithm: 'HS256',
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
    expiresIn: '1h',
  });
  return {
    headers: { authorization: `Bearer ${token}` },
    ip: '127.0.0.1',
    requestId: 'req-test-001',
    method: 'POST',
    url: '/api/moderator/test',
  };
}

describe('Moderator RBAC & Security Enforcement', () => {
  let rbacService;
  let moderationService;
  let adminRbacService;
  let modController;
  let adminRbacController;

  beforeEach(() => {
    rbacService = new RbacService();
    moderationService = new ModerationService(rbacService);
    adminRbacService = new AdminRbacService(rbacService);
    modController = new ModerationController(moderationService, rbacService, {});
    adminRbacController = new AdminRbacController(adminRbacService);

    jest.spyOn(RolePermission, 'findAll').mockResolvedValue([]);
    jest.spyOn(UserPermission, 'findAll').mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('denies unauthenticated and listener users from accessing moderation endpoints', async () => {
    await expect(modController.getOverview({ headers: {} })).rejects.toThrow(
      UnauthorizedException,
    );

    jest.spyOn(User, 'findByPk').mockResolvedValue({
      id: LISTENER_ID,
      role: 'listener',
      is_suspended: false,
    });
    const listenerReq = makeAuthReq(LISTENER_ID, 'listener');
    await expect(modController.getOverview(listenerReq)).rejects.toThrow(ForbiddenException);
    await expect(modController.listReports({}, listenerReq)).rejects.toThrow(ForbiddenException);
  });

  it('grants Admin full access and Moderator access to explicitly granted permissions', async () => {
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: ADMIN_ID,
      role: 'admin',
      is_suspended: false,
    });
    const adminEff = await rbacService.getEffectivePermissions(ADMIN_ID, 'admin');
    expect(adminEff.permissions).toContain(PERMISSIONS.USERS_SUSPEND);
    expect(adminEff.permissions).toContain(PERMISSIONS.TRACKS_RESTORE);

    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: MOD_ID,
      role: 'moderator',
      is_suspended: false,
    });
    const modEff = await rbacService.getEffectivePermissions(MOD_ID, 'moderator');
    expect(modEff.permissions).toContain(PERMISSIONS.DASHBOARD_MODERATION_READ);
    expect(modEff.permissions).toContain(PERMISSIONS.REPORTS_READ);
    expect(modEff.permissions).toContain(PERMISSIONS.USERS_WARN);
    // Least-privilege default: suspend & restore are NOT enabled by default
    expect(modEff.permissions).not.toContain(PERMISSIONS.USERS_SUSPEND);
    expect(modEff.permissions).not.toContain(PERMISSIONS.TRACKS_RESTORE);
  });

  it('blocks Moderator from Payments, Discounts, Backups, Media/CDN Metrics, Permissions, Self-Promotion, and Permanent Track Deletion', async () => {
    jest.spyOn(User, 'findByPk').mockResolvedValue({
      id: MOD_ID,
      role: 'moderator',
      is_suspended: false,
    });
    const modReq = makeAuthReq(MOD_ID, 'moderator');

    // 1. Payment & Subscription endpoints
    const premiumCtrl = new AdminPremiumController({}, {});
    await expect(premiumCtrl.listPayments('', '', 1, 20, modReq)).rejects.toThrow(ForbiddenException);
    await expect(premiumCtrl.refundPayment('pay-1', {}, modReq)).rejects.toThrow(ForbiddenException);

    // 2. Discount endpoints
    const discountCtrl = new AdminDiscountController({});
    await expect(discountCtrl.list('', 'all', 'all', 1, 20, modReq)).rejects.toThrow(ForbiddenException);

    // 3. Backup endpoints
    const backupCtrl = new BackupController({});
    await expect(backupCtrl.listBackups(modReq)).rejects.toThrow(ForbiddenException);
    await expect(backupCtrl.createBackup(modReq)).rejects.toThrow(ForbiddenException);

    // 4. Infrastructure / CDN Media metrics endpoint (Vulnerability #1 closed)
    const mediaCtrl = new MediaController({});
    await expect(mediaCtrl.getAdminMediaMetrics(modReq)).rejects.toThrow(ForbiddenException);
    await expect(mediaCtrl.purgeMediaCache(modReq, { urls: [] })).rejects.toThrow(ForbiddenException);

    // 5. Permission modification & Moderator role assignment (Self-promotion blocked)
    await expect(
      adminRbacController.updateModeratorPermissions(MOD_ID, { grant: [PERMISSIONS.USERS_SUSPEND] }, modReq),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      adminRbacController.assignModerator({ userId: LISTENER_ID }, modReq),
    ).rejects.toThrow(ForbiddenException);

    // 6. Admin account management & permanent track deletion
    const adminCtrl = new AdminController({}, {});
    await expect(adminCtrl.updateUserRole(MOD_ID, { role: 'admin' }, modReq)).rejects.toThrow(ForbiddenException);
    await expect(adminCtrl.deleteTrack(TRACK_ID, modReq)).rejects.toThrow(ForbiddenException);

    // 7. Destructive REMOVE_TRACK action in ReportingController blocked for Moderator
    const reportingCtrl = new ReportingController({});
    await expect(
      reportingCtrl.executeModerationAction(modReq, REPORT_ID, { actionType: 'REMOVE_TRACK' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('prevents Moderator from warning/suspending Admin or fellow Moderator accounts and prevents accessing private playlists', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));

    // Target is Admin -> 403 Forbidden
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: ADMIN_ID,
      username: 'rootadmin',
      role: 'admin',
      is_suspended: false,
    });
    await expect(
      moderationService.warnUser({ userId: MOD_ID, role: 'moderator' }, ADMIN_ID, 'Attempting escalation'),
    ).rejects.toThrow(ForbiddenException);

    // Target is Private Playlist -> 403 Forbidden
    jest.spyOn(Playlist, 'findByPk').mockResolvedValueOnce({
      id: PLAYLIST_ID,
      name: 'My Private Mix',
      is_public: false,
      status: 'active',
    });
    await expect(
      moderationService.moderatePlaylist(
        { userId: MOD_ID, role: 'moderator', permissions: [PERMISSIONS.PLAYLISTS_HIDE] },
        PLAYLIST_ID,
        { action: 'hide', reason: 'Violation' },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('enforces per-user permission revocation and blocks suspended Moderator accounts immediately', async () => {
    // Moderator explicitly denied `reports.read`
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: MOD_ID,
      role: 'moderator',
      is_suspended: false,
    });
    jest.spyOn(UserPermission, 'findAll').mockResolvedValueOnce([
      { permission_code: PERMISSIONS.REPORTS_READ, effect: 'deny' },
    ]);

    const modReq = makeAuthReq(MOD_ID, 'moderator');
    await expect(modController.listReports({}, modReq)).rejects.toThrow(ForbiddenException);

    // Suspended moderator account is denied immediately
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: MOD_ID,
      role: 'moderator',
      is_suspended: true,
    });
    await expect(modController.getOverview(modReq)).rejects.toThrow(ForbiddenException);
  });

  it('records immutable audit logs with actor, previousState, newState, reason, and requestId on moderation actions', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));

    const trackModel = {
      id: TRACK_ID,
      title: 'Flagged Track',
      artist_id: '77777777-7777-4777-8777-777777777777',
      status: 'published',
      update: jest.fn().mockResolvedValue(true),
    };
    jest.spyOn(Track, 'findByPk').mockResolvedValueOnce(trackModel);
    jest.spyOn(TrackModeration, 'findOrCreate').mockResolvedValueOnce([{ update: jest.fn() }, true]);
    jest.spyOn(ArtistNotification, 'create').mockResolvedValueOnce({});
    const auditSpy = jest.spyOn(AdminAuditLog, 'create').mockResolvedValueOnce({ id: 'aud-1' });

    const res = await moderationService.reviewTrack(
      { userId: MOD_ID, role: 'moderator', permissions: [PERMISSIONS.TRACKS_DISABLE] },
      TRACK_ID,
      { action: 'disable', reason: 'Verified copyright mismatch' },
      { ipAddress: '127.0.0.1', requestId: 'req-audit-99' },
    );

    expect(res.status).toBe('hidden');
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_id: MOD_ID,
        actor_role: 'moderator',
        action: 'MOD_TRACK_DISABLE',
        target_type: 'track',
        target_id: TRACK_ID,
        request_id: 'req-audit-99',
        details_json: expect.objectContaining({
          previousState: { status: 'published' },
          newState: { status: 'hidden', moderation_status: 'DISABLED' },
          reason: 'Verified copyright mismatch',
        }),
      }),
      { transaction: fakeTx },
    );
  });
});
