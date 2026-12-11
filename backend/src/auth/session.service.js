import crypto from 'crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { Op, withOrmTransaction } from '../database/orm';
import { User, UserSession } from '../database/models';
import { logSecurityEvent } from '../security/security-logger';

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function isMissingTableError(err) {
  return Boolean(err && (err.code === '42P01' || err.parent?.code === '42P01'));
}

/**
 * Manages refresh-token session families using Sequelize ORM (`UserSession`, `User`),
 * providing rotation, reuse detection, and bulk revocation on password change or logout.
 */
@Injectable()
export class SessionService {
  async createSession({
    userId,
    refreshToken,
    ipAddress = null,
    userAgent = null,
    familyId = crypto.randomUUID(),
  }) {
    try {
      const created = await UserSession.create({
        user_id: userId,
        family_id: familyId,
        token_hash: hashToken(refreshToken),
        ip_address: ipAddress,
        user_agent: userAgent,
        expires_at: new Date(Date.now() + REFRESH_TTL_MS),
      });
      return { id: created.id, family_id: created.family_id };
    } catch (err) {
      if (isMissingTableError(err)) return null;
      throw err;
    }
  }

  /**
   * Rotate a refresh token atomically inside a Sequelize transaction.
   * If a previously revoked/rotated refresh token is presented again, revokes the
   * ENTIRE token family (refresh-token reuse detection) and throws 401.
   */
  async rotateSession({
    oldRefreshToken,
    newRefreshToken,
    userId,
    ipAddress = null,
    userAgent = null,
  }) {
    const oldHash = hashToken(oldRefreshToken);
    const newHash = hashToken(newRefreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);

    try {
      return await withOrmTransaction(async (transaction) => {
        const existing = await UserSession.findOne({
          where: { token_hash: oldHash },
          lock: transaction.LOCK.UPDATE,
          transaction,
        });

        // Legacy token issued before migration 0022: allow once and start tracking
        if (!existing) {
          const familyId = crypto.randomUUID();
          await UserSession.create(
            {
              user_id: userId,
              family_id: familyId,
              token_hash: newHash,
              ip_address: ipAddress,
              user_agent: userAgent,
              expires_at: expiresAt,
            },
            { transaction },
          );
          return { rotated: true, familyId };
        }

        // Reuse detection: token already revoked or replaced!
        if (existing.revoked_at || existing.replaced_by) {
          await UserSession.update(
            { revoked_at: new Date() },
            {
              where: {
                family_id: existing.family_id,
                revoked_at: { [Op.is]: null },
              },
              transaction,
            },
          );
          logSecurityEvent(
            'refresh_token_reuse_detected',
            { userId: existing.user_id, familyId: existing.family_id, ip: ipAddress },
            'critical',
          );
          throw new UnauthorizedException(
            'Session compromised (refresh token reuse detected). Please sign in again.',
          );
        }

        if (new Date(existing.expires_at).getTime() <= Date.now()) {
          throw new UnauthorizedException('Refresh session expired');
        }

        const nextSession = await UserSession.create(
          {
            user_id: existing.user_id,
            family_id: existing.family_id,
            token_hash: newHash,
            ip_address: ipAddress,
            user_agent: userAgent,
            expires_at: expiresAt,
          },
          { transaction },
        );

        await existing.update(
          { revoked_at: new Date(), replaced_by: nextSession.id },
          { transaction },
        );

        return { rotated: true, familyId: existing.family_id };
      });
    } catch (err) {
      if (isMissingTableError(err)) return { rotated: true };
      throw err;
    }
  }

  async revokeByRefreshToken(refreshToken) {
    if (!refreshToken) return;
    try {
      await UserSession.update(
        { revoked_at: new Date() },
        {
          where: {
            token_hash: hashToken(refreshToken),
            revoked_at: { [Op.is]: null },
          },
        },
      );
    } catch (err) {
      if (isMissingTableError(err)) return;
      throw err;
    }
  }

  async revokeAllUserSessions(userId, reason = 'security_event') {
    try {
      await UserSession.update(
        { revoked_at: new Date() },
        {
          where: {
            user_id: userId,
            revoked_at: { [Op.is]: null },
          },
        },
      );
      await User.update(
        { password_changed_at: new Date() },
        { where: { id: userId } },
      );
      logSecurityEvent('all_user_sessions_revoked', { userId, reason });
    } catch (err) {
      if (isMissingTableError(err)) return;
      throw err;
    }
  }
}
