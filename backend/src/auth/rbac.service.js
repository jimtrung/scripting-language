import {
  Injectable,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { isUuid } from '../database/orm';
import { User, RolePermission, UserPermission } from '../database/models';
import { requireAuth } from './jwt-auth.guard';
import {
  ALL_PERMISSION_CODES,
  DEFAULT_MODERATOR_PERMISSIONS,
  VALID_PERMISSION_SET,
  PERMISSIONS_METADATA_KEY,
} from './permissions';
import { getClientIp, logSecurityEvent } from '../security/security-logger';
import { getRedisClient } from './otp-store';

const PERM_CACHE_TTL_MS = 60_000;
const memoryPermissionCache = new Map();

function getReadyRedis() {
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const client = getRedisClient();
    if (client && client.status === 'ready') return client;
  } catch {
    // fallback
  }
  return null;
}

@Injectable()
export class RbacService {
  async invalidateUserPermissions(userId) {
    if (!userId) return;
    memoryPermissionCache.delete(userId);
    const redis = getReadyRedis();
    if (redis) {
      await redis.del(`rbac:perms:${userId}`).catch(() => {});
    }
  }

  async invalidateAllPermissionCaches() {
    memoryPermissionCache.clear();
  }

  /**
   * Computes the authoritative effective permission set for a user directly from DB state.
   * - Admin: full access to all permissions.
   * - Suspended account: empty set.
   * - Moderator: least-privilege defaults + role_permissions + per-user allow/deny overrides.
   * - Listener / Artist: empty moderation permission set.
   */
  async getEffectivePermissions(userId, role = null) {
    if (!isUuid(userId)) {
      return { role: 'listener', isSuspended: false, permissions: [] };
    }

    if (process.env.NODE_ENV !== 'test') {
      const mem = memoryPermissionCache.get(userId);
      if (mem && mem.expiresAt > Date.now()) {
        return mem.value;
      }
      const redis = getReadyRedis();
      if (redis) {
        try {
          const raw = await redis.get(`rbac:perms:${userId}`);
          if (raw) {
            const parsed = JSON.parse(raw);
            memoryPermissionCache.set(userId, {
              value: parsed,
              expiresAt: Date.now() + PERM_CACHE_TTL_MS,
            });
            return parsed;
          }
        } catch {
          // ignore cache miss
        }
      }
    }

    const user = await User.findByPk(userId, {
      attributes: ['id', 'role', 'is_suspended', 'username', 'email'],
    });
    if (!user) {
      throw new UnauthorizedException('User account no longer exists');
    }

    const effectiveRole = user.role || role || 'listener';
    const isSuspended = Boolean(user.is_suspended);

    if (isSuspended) {
      return { role: effectiveRole, isSuspended: true, permissions: [] };
    }

    if (effectiveRole === 'admin') {
      const res = {
        role: 'admin',
        isSuspended: false,
        permissions: [...ALL_PERMISSION_CODES],
      };
      await this._storeCache(userId, res);
      return res;
    }

    if (effectiveRole !== 'moderator') {
      const res = { role: effectiveRole, isSuspended: false, permissions: [] };
      await this._storeCache(userId, res);
      return res;
    }

    const permSet = new Set(DEFAULT_MODERATOR_PERMISSIONS);

    const [roleRows, userRows] = await Promise.all([
      RolePermission.findAll({
        where: { role: 'moderator' },
        attributes: ['permission_code', 'granted'],
      }).catch(() => []),
      UserPermission.findAll({
        where: { user_id: userId },
        attributes: ['permission_code', 'effect'],
      }).catch(() => []),
    ]);

    for (const r of roleRows) {
      if (!VALID_PERMISSION_SET.has(r.permission_code)) continue;
      if (r.granted) permSet.add(r.permission_code);
      else permSet.delete(r.permission_code);
    }

    for (const u of userRows) {
      if (!VALID_PERMISSION_SET.has(u.permission_code)) continue;
      if (u.effect === 'allow') permSet.add(u.permission_code);
      else if (u.effect === 'deny') permSet.delete(u.permission_code);
    }

    const res = {
      role: 'moderator',
      isSuspended: false,
      permissions: [...permSet].sort(),
    };
    await this._storeCache(userId, res);
    return res;
  }

  async _storeCache(userId, value) {
    if (process.env.NODE_ENV === 'test') return;
    memoryPermissionCache.set(userId, {
      value,
      expiresAt: Date.now() + PERM_CACHE_TTL_MS,
    });
    const redis = getReadyRedis();
    if (redis) {
      await redis
        .set(`rbac:perms:${userId}`, JSON.stringify(value), 'PX', PERM_CACHE_TTL_MS)
        .catch(() => {});
    }
  }

  /**
   * Server-side permission enforcement for any controller endpoint.
   * Accepts a single permission code or an array of required permissions (ALL required by default,
   * or pass `{ mode: 'any' }` to require at least one).
   */
  async requirePermission(request, required, { mode = 'all' } = {}) {
    const payload = requireAuth(request);
    const requiredList = (Array.isArray(required) ? required : [required]).filter(Boolean);

    const effective = await this.getEffectivePermissions(payload.userId, payload.role);

    if (effective.isSuspended) {
      logSecurityEvent(
        'authz_suspended_account_denied',
        {
          userId: payload.userId,
          role: effective.role,
          ip: getClientIp(request),
          path: request?.originalUrl || request?.url,
        },
        'warn',
      );
      throw new ForbiddenException('Account is suspended');
    }

    const grantedSet = new Set(effective.permissions);
    const allowed =
      effective.role === 'admin' ||
      requiredList.length === 0 ||
      (mode === 'any'
        ? requiredList.some((p) => grantedSet.has(p))
        : requiredList.every((p) => grantedSet.has(p)));

    if (!allowed) {
      logSecurityEvent(
        'authz_permission_denied',
        {
          userId: payload.userId,
          role: effective.role,
          requiredPermissions: requiredList,
          ip: getClientIp(request),
          method: request?.method,
          path: request?.originalUrl || request?.url,
        },
        'warn',
      );
      throw new ForbiddenException('Insufficient permissions for this operation');
    }

    return {
      ...payload,
      role: effective.role,
      permissions: effective.permissions,
    };
  }
}

/**
 * Reusable NestJS Guard for @RequirePermissions(...) decorator.
 */
@Injectable()
export class PermissionsGuard {
  constructor(reflector, rbacService) {
    this.reflector = reflector;
    this.rbacService = rbacService || new RbacService();
  }

  async canActivate(context) {
    const handler = context.getHandler();
    const cls = context.getClass();
    const required =
      (this.reflector &&
        (this.reflector.get(PERMISSIONS_METADATA_KEY, handler) ||
          this.reflector.get(PERMISSIONS_METADATA_KEY, cls))) ||
      [];

    if (!required.length) return true;
    const req = context.switchToHttp().getRequest();
    req.rbacActor = await this.rbacService.requirePermission(req, required);
    return true;
  }
}
