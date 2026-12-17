import jwt from 'jsonwebtoken';
import {
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { isUuid } from '../database/orm';
import { User } from '../database/models';
import { getClientIp, logSecurityEvent } from '../security/security-logger';

export const JWT_ALGORITHM = 'HS256';
const DEFAULT_DEV_SECRET = 'your-secret-key';

export function getJwtIssuer() {
  return process.env.JWT_ISSUER || 'resonance-api';
}

export function getJwtAudience() {
  return process.env.JWT_AUDIENCE || 'resonance-web';
}

/**
 * Resolve JWT signing secret. Fails closed in production if missing or default.
 */
export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (
    process.env.NODE_ENV === 'production' &&
    (!secret || secret === DEFAULT_DEV_SECRET || secret.length < 32)
  ) {
    throw new Error(
      'JWT_SECRET must be set to a strong secret (>= 32 chars) in production',
    );
  }
  return secret || DEFAULT_DEV_SECRET;
}

/**
 * Extract and verify the access JWT payload from Authorization Bearer header
 * or the access_token cookie. Rejects refresh tokens.
 */
export function extractAuthPayload(request) {
  let token = null;
  const authHeader = request?.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (request?.cookies && request.cookies.access_token) {
    token = request.cookies.access_token;
  }

  if (!token) {
    return null;
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: [JWT_ALGORITHM],
    });
    if (
      !decoded ||
      typeof decoded !== 'object' ||
      decoded.type === 'refresh' ||
      decoded.type === 'mfa_challenge'
    ) {
      return null;
    }
    if (decoded.iss && decoded.iss !== getJwtIssuer()) {
      return null;
    }
    if (decoded.aud && decoded.aud !== getJwtAudience()) {
      return null;
    }
    return {
      userId: decoded.sub || null,
      role: decoded.role || 'listener',
      username: decoded.username || null,
      email: decoded.email || null,
    };
  } catch {
    return null;
  }
}

/**
 * Extracts the userId (sub claim) from a Bearer JWT in the Authorization header
 * or from the access_token cookie.
 * Returns null if the token is missing, malformed, or invalid.
 */
export function extractUserId(request) {
  const payload = extractAuthPayload(request);
  return payload ? payload.userId : null;
}

/**
 * Enforce that the incoming request has a valid authenticated user.
 */
export function requireAuth(request) {
  const payload = extractAuthPayload(request);
  if (!payload || !payload.userId) {
    logSecurityEvent(
      'auth_required_denied',
      {
        ip: getClientIp(request),
        method: request?.method,
        path: request?.originalUrl || request?.url,
      },
      'warn',
    );
    throw new UnauthorizedException('Authentication required');
  }
  return payload;
}

/**
 * Enforce that the authenticated user has one of the allowed roles,
 * verified against the current database role (prevents stale-JWT privilege retention).
 */
export async function requireRole(request, allowedRoles = []) {
  const payload = requireAuth(request);

  let effectiveRole = payload.role;
  if (isUuid(payload.userId)) {
    const user = await User.findByPk(payload.userId, {
      attributes: ['role', 'is_suspended'],
    });
    if (!user) {
      logSecurityEvent(
        'authz_user_not_found',
        {
          userId: payload.userId,
          ip: getClientIp(request),
          path: request?.originalUrl || request?.url,
        },
        'warn',
      );
      throw new UnauthorizedException('User account no longer exists');
    }
    if (user.is_suspended) {
      logSecurityEvent(
        'authz_suspended_account_denied',
        {
          userId: payload.userId,
          role: user.role,
          ip: getClientIp(request),
          path: request?.originalUrl || request?.url,
        },
        'warn',
      );
      throw new ForbiddenException('Account is suspended');
    }
    effectiveRole = user.role;
  }

  if (!allowedRoles.includes(effectiveRole)) {
    logSecurityEvent(
      'authz_role_denied',
      {
        userId: payload.userId,
        role: effectiveRole,
        requiredRoles: allowedRoles,
        ip: getClientIp(request),
        method: request?.method,
        path: request?.originalUrl || request?.url,
      },
      'warn',
    );
    throw new ForbiddenException('Insufficient permissions');
  }

  return { ...payload, role: effectiveRole };
}
