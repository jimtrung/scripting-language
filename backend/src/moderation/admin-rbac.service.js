import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  Profile,
  UserPermission,
  UserSession,
  AdminAuditLog,
} from '../database/models';
import {
  PERMISSION_CATALOG,
  DEFAULT_MODERATOR_PERMISSIONS,
  VALID_PERMISSION_SET,
} from '../auth/permissions';
import { RbacService } from '../auth/rbac.service';

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

@Injectable()
export class AdminRbacService {
  constructor(rbacService) {
    this.rbacService = rbacService || new RbacService();
  }

  getPermissionsCatalog() {
    return {
      permissions: PERMISSION_CATALOG,
      default_moderator_permissions: DEFAULT_MODERATOR_PERMISSIONS,
    };
  }

  async listModerators() {
    const mods = await User.findAll({
      where: { role: 'moderator' },
      attributes: [
        'id',
        'username',
        'email',
        'role',
        'is_verified',
        'is_suspended',
        'suspended_at',
        'suspension_reason',
        'created_at',
      ],
      include: [
        { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
        { model: UserPermission, as: 'permissionOverrides', required: false },
      ],
      order: [['created_at', 'DESC']],
    });

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const modIds = mods.map((m) => m.id);
    const recentLogs = modIds.length
      ? await AdminAuditLog.findAll({
          where: {
            actor_id: { [Op.in]: modIds },
            created_at: { [Op.gte]: thirtyDaysAgo },
          },
          attributes: ['actor_id', 'created_at'],
        })
      : [];

    const activityMap = new Map();
    const lastActiveMap = new Map();
    for (const log of recentLogs) {
      activityMap.set(log.actor_id, (activityMap.get(log.actor_id) || 0) + 1);
      const prev = lastActiveMap.get(log.actor_id);
      if (!prev || new Date(log.created_at) > new Date(prev)) {
        lastActiveMap.set(log.actor_id, log.created_at);
      }
    }

    const results = [];
    for (const m of mods) {
      const plain = toPlain(m);
      const effective = await this.rbacService.getEffectivePermissions(plain.id, 'moderator');
      results.push({
        id: plain.id,
        username: plain.username,
        email: plain.email,
        display_name: plain.profile?.name || plain.username,
        avatar_url: plain.profile?.avatar_url || null,
        role: plain.role,
        is_suspended: Boolean(plain.is_suspended),
        suspended_at: plain.suspended_at || null,
        suspension_reason: plain.suspension_reason || null,
        effective_permissions: effective.permissions,
        overrides: (plain.permissionOverrides || []).map((o) => ({
          permission_code: o.permission_code,
          effect: o.effect,
        })),
        actions_last_30d: activityMap.get(plain.id) || 0,
        last_active_at: lastActiveMap.get(plain.id) || null,
        created_at: plain.created_at,
      });
    }

    return results;
  }

  async assignModeratorRole(adminActor, targetUserId, reqMeta = {}) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');

    const updated = await withOrmTransaction(async (transaction) => {
      const user = await User.findByPk(targetUserId, {
        attributes: ['id', 'username', 'role', 'is_suspended'],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!user) throw new NotFoundException('User not found');
      if (user.role === 'admin') {
        throw new ForbiddenException('Cannot change an administrator into a moderator');
      }

      const prevRole = user.role;
      await user.update({ role: 'moderator', updated_at: new Date() }, { transaction });

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: 'admin',
          action: 'ADMIN_MODERATOR_ASSIGNED',
          target_type: 'user',
          target_id: user.id,
          details_json: { previousState: { role: prevRole }, newState: { role: 'moderator' } },
          ip_address: reqMeta.ipAddress || null,
          request_id: reqMeta.requestId || null,
        },
        { transaction },
      );

      return { id: user.id, username: user.username, previous_role: prevRole, role: 'moderator' };
    });

    await this.rbacService.invalidateUserPermissions(targetUserId);
    return updated;
  }

  async revokeModeratorRole(adminActor, targetUserId, reqMeta = {}) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');

    const updated = await withOrmTransaction(async (transaction) => {
      const user = await User.findByPk(targetUserId, {
        attributes: ['id', 'username', 'role'],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!user) throw new NotFoundException('User not found');
      if (user.role !== 'moderator') {
        throw new BadRequestException('Target user is not currently a moderator');
      }

      await user.update({ role: 'listener', updated_at: new Date() }, { transaction });
      await UserPermission.destroy({ where: { user_id: user.id }, transaction });

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: 'admin',
          action: 'ADMIN_MODERATOR_REVOKED',
          target_type: 'user',
          target_id: user.id,
          details_json: { previousState: { role: 'moderator' }, newState: { role: 'listener' } },
          ip_address: reqMeta.ipAddress || null,
          request_id: reqMeta.requestId || null,
        },
        { transaction },
      );

      return { id: user.id, username: user.username, role: 'listener' };
    });

    await this.rbacService.invalidateUserPermissions(targetUserId);
    return updated;
  }

  async getModeratorPermissions(targetUserId) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');
    const user = await User.findByPk(targetUserId, {
      attributes: ['id', 'username', 'role', 'is_suspended'],
    });
    if (!user) throw new NotFoundException('User not found');

    const [effective, overrides] = await Promise.all([
      this.rbacService.getEffectivePermissions(targetUserId, user.role),
      UserPermission.findAll({
        where: { user_id: targetUserId },
        attributes: ['permission_code', 'effect', 'updated_at'],
      }),
    ]);

    return {
      user: toPlain(user),
      effective_permissions: effective.permissions,
      overrides: overrides.map(toPlain),
    };
  }

  async updateModeratorPermissions(
    adminActor,
    targetUserId,
    { grant = [], revoke = [], resetToDefaults = false } = {},
    reqMeta = {},
  ) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');

    const grantList = (Array.isArray(grant) ? grant : []).filter(Boolean);
    const revokeList = (Array.isArray(revoke) ? revoke : []).filter(Boolean);
    for (const code of [...grantList, ...revokeList]) {
      if (!VALID_PERMISSION_SET.has(code)) {
        throw new BadRequestException(`Unknown permission code: "${code}"`);
      }
    }

    const before = await this.rbacService.getEffectivePermissions(targetUserId);

    await withOrmTransaction(async (transaction) => {
      const user = await User.findByPk(targetUserId, {
        attributes: ['id', 'role'],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!user) throw new NotFoundException('User not found');
      if (user.role === 'admin') {
        throw new ForbiddenException('Admin permissions cannot be overridden');
      }
      if (user.role !== 'moderator') {
        throw new BadRequestException('Permissions can only be customized for moderator accounts');
      }

      if (resetToDefaults) {
        await UserPermission.destroy({ where: { user_id: targetUserId }, transaction });
      }

      for (const code of grantList) {
        const [rec, created] = await UserPermission.findOrCreate({
          where: { user_id: targetUserId, permission_code: code },
          defaults: {
            user_id: targetUserId,
            permission_code: code,
            effect: 'allow',
            granted_by: adminActor.userId,
          },
          transaction,
        });
        if (!created) {
          await rec.update(
            { effect: 'allow', granted_by: adminActor.userId, updated_at: new Date() },
            { transaction },
          );
        }
      }

      for (const code of revokeList) {
        const [rec, created] = await UserPermission.findOrCreate({
          where: { user_id: targetUserId, permission_code: code },
          defaults: {
            user_id: targetUserId,
            permission_code: code,
            effect: 'deny',
            granted_by: adminActor.userId,
          },
          transaction,
        });
        if (!created) {
          await rec.update(
            { effect: 'deny', granted_by: adminActor.userId, updated_at: new Date() },
            { transaction },
          );
        }
      }

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: 'admin',
          action: 'ADMIN_MODERATOR_PERMISSIONS_UPDATED',
          target_type: 'user',
          target_id: targetUserId,
          details_json: {
            previousState: { permissions: before.permissions },
            newState: { grant: grantList, revoke: revokeList, resetToDefaults },
          },
          ip_address: reqMeta.ipAddress || null,
          request_id: reqMeta.requestId || null,
        },
        { transaction },
      );
    });

    await this.rbacService.invalidateUserPermissions(targetUserId);
    return this.getModeratorPermissions(targetUserId);
  }

  async suspendModerator(adminActor, targetUserId, reason, reqMeta = {}) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) {
      throw new BadRequestException('Suspension reason is required');
    }

    const res = await withOrmTransaction(async (transaction) => {
      const user = await User.findByPk(targetUserId, {
        attributes: ['id', 'username', 'role', 'is_suspended'],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!user) throw new NotFoundException('User not found');
      if (user.role !== 'moderator') {
        throw new BadRequestException('Target account is not a moderator');
      }

      const now = new Date();
      await user.update(
        {
          is_suspended: true,
          suspended_at: now,
          suspension_reason: cleanReason,
          suspended_by: adminActor.userId,
          updated_at: now,
        },
        { transaction },
      );
      await UserSession.update(
        { revoked_at: now },
        { where: { user_id: user.id, revoked_at: null }, transaction },
      ).catch(() => {});

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: 'admin',
          action: 'ADMIN_MODERATOR_SUSPENDED',
          target_type: 'user',
          target_id: user.id,
          details_json: { previousState: { is_suspended: false }, newState: { is_suspended: true }, reason: cleanReason },
          ip_address: reqMeta.ipAddress || null,
          request_id: reqMeta.requestId || null,
        },
        { transaction },
      );
      return { id: user.id, is_suspended: true };
    });

    await this.rbacService.invalidateUserPermissions(targetUserId);
    return res;
  }

  async restoreModerator(adminActor, targetUserId, reason = '', reqMeta = {}) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');

    const res = await withOrmTransaction(async (transaction) => {
      const user = await User.findByPk(targetUserId, {
        attributes: ['id', 'username', 'role', 'is_suspended'],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!user) throw new NotFoundException('User not found');
      if (user.role !== 'moderator') {
        throw new BadRequestException('Target account is not a moderator');
      }

      await user.update(
        {
          is_suspended: false,
          suspended_at: null,
          suspension_reason: null,
          suspended_by: null,
          updated_at: new Date(),
        },
        { transaction },
      );

      await AdminAuditLog.create(
        {
          actor_id: adminActor.userId,
          actor_role: 'admin',
          action: 'ADMIN_MODERATOR_RESTORED',
          target_type: 'user',
          target_id: user.id,
          details_json: { previousState: { is_suspended: true }, newState: { is_suspended: false }, reason: String(reason || '').trim() },
          ip_address: reqMeta.ipAddress || null,
          request_id: reqMeta.requestId || null,
        },
        { transaction },
      );
      return { id: user.id, is_suspended: false };
    });

    await this.rbacService.invalidateUserPermissions(targetUserId);
    return res;
  }

  async getModeratorActivity(targetUserId, { page = 1, pageSize = 25 } = {}) {
    if (!isUuid(targetUserId)) throw new NotFoundException('User not found');
    const p = Math.max(parseInt(page, 10) || 1, 1);
    const ps = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 100);

    const { count, rows } = await AdminAuditLog.findAndCountAll({
      where: { actor_id: targetUserId },
      order: [['created_at', 'DESC']],
      limit: ps,
      offset: (p - 1) * ps,
    });
    return { items: rows.map(toPlain), total: Number(count || 0), page: p, pageSize: ps };
  }
}
