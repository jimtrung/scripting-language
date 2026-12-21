import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { Op, withOrmTransaction } from '../database/orm';
import { User, UserTwoFactor, UserRecoveryCode } from '../database/models';
import {
  generateBase32Secret,
  verifyTotp,
  buildOtpAuthUri,
  generateQrCodeDataUrl,
  encryptTotpSecret,
  decryptTotpSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  verifyRecoveryCode,
  DEFAULT_RECOVERY_CODE_COUNT,
} from '../security/totp';
import { logSecurityEvent } from '../security/security-logger';
import { escapeHtml } from '../security/file-validation';
import { sendEmail } from './mailer';
import { getRedisClient } from './otp-store';
import {
  getJwtSecret,
  getJwtIssuer,
  getJwtAudience,
  JWT_ALGORITHM,
} from './jwt-auth.guard';

const MFA_CHALLENGE_TTL_SEC = 5 * 60; // 5 minutes
const MFA_CHALLENGE_MAX_ATTEMPTS = 5;
const memoryMfaChallenges = new Map(); // challengeId -> record

function isMissingTableError(err) {
  return Boolean(err && (err.code === '42P01' || err.parent?.code === '42P01'));
}

function getReadyRedis() {
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const client = getRedisClient();
    if (client && client.status === 'ready') return client;
  } catch {
    // Fallback to in-memory
  }
  return null;
}

@Injectable()
export class TwoFactorService {
  // ---------------------------------------------------------------------------
  // Status & Checks
  // ---------------------------------------------------------------------------

  async isEnabled(userId) {
    try {
      const row = await UserTwoFactor.findByPk(userId, {
        attributes: ['two_factor_enabled'],
      });
      return Boolean(row?.two_factor_enabled);
    } catch (err) {
      if (isMissingTableError(err)) return false;
      throw err;
    }
  }

  async getStatus(userId) {
    const [tf, remaining, user] = await Promise.all([
      UserTwoFactor.findByPk(userId, {
        attributes: [
          'two_factor_enabled',
          'two_factor_confirmed_at',
          'two_factor_pending_secret_encrypted',
        ],
      }),
      UserRecoveryCode.count({
        where: { user_id: userId, used_at: { [Op.is]: null } },
      }),
      User.findByPk(userId, { attributes: ['id', 'password'] }),
    ]);

    const confirmedAt = tf?.two_factor_confirmed_at || null;
    return {
      enabled: Boolean(tf?.two_factor_enabled),
      confirmedAt,
      enrolledAt: confirmedAt,
      hasPendingSetup: Boolean(!tf?.two_factor_enabled && tf?.two_factor_pending_secret_encrypted),
      remainingRecoveryCodes: remaining || 0,
      hasPassword: Boolean(user?.password),
    };
  }

  // ---------------------------------------------------------------------------
  // Enrollment Flow (Pending Secret -> Verify -> Activate -> 10 Recovery Codes)
  // ---------------------------------------------------------------------------

  /**
   * Step 1 of 2FA enrollment: generate a fresh encrypted pending TOTP secret,
   * standard otpauth:// URI, and local PNG data URL QR code.
   * Never overwrites or disables an already-active 2FA configuration.
   */
  async beginSetup(userId) {
    const user = await User.findByPk(userId, {
      attributes: ['id', 'username', 'email'],
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const existing = await UserTwoFactor.findByPk(userId, {
      attributes: ['user_id', 'two_factor_enabled'],
    });
    if (existing?.two_factor_enabled) {
      throw new BadRequestException(
        'Two-factor authentication is already enabled. Disable it first to reconfigure.',
      );
    }

    const secret = generateBase32Secret(20);
    const encryptedPending = encryptTotpSecret(secret);
    const issuer = (process.env.TOTP_ISSUER || 'Resonance').trim();
    const otpauthUri = buildOtpAuthUri({
      secret,
      accountName: user.email || user.username,
      issuer,
    });
    const qrCodeDataUrl = await generateQrCodeDataUrl(otpauthUri);

    if (existing) {
      await UserTwoFactor.update(
        {
          two_factor_pending_secret_encrypted: encryptedPending,
          two_factor_enabled: false,
          two_factor_last_used_step: null,
        },
        { where: { user_id: userId } },
      );
    } else {
      await UserTwoFactor.create({
        user_id: userId,
        two_factor_enabled: false,
        two_factor_secret_encrypted: null,
        two_factor_confirmed_at: null,
        two_factor_pending_secret_encrypted: encryptedPending,
        two_factor_last_used_step: null,
      });
    }

    logSecurityEvent('2fa_setup_initiated', { userId });

    return {
      secret,
      manualEntryKey: secret,
      issuer,
      accountName: user.email || user.username,
      otpauthUri,
      qrCodeDataUrl,
      qrCodeUrl: qrCodeDataUrl,
    };
  }

  /**
   * Step 2 of 2FA enrollment: verify a live 6-digit TOTP code against the pending secret
   * before activating 2FA, record two_factor_last_used_step for replay protection,
   * promote the secret, clear the pending secret, and return 10 single-use recovery codes once.
   */
  async verifyAndEnable(userId, code) {
    const cleanCode = String(code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      throw new BadRequestException('A valid 6-digit verification code is required');
    }

    const row = await UserTwoFactor.findByPk(userId);
    if (!row) {
      throw new BadRequestException('2FA setup has not been initiated');
    }
    if (row.two_factor_enabled) {
      throw new BadRequestException('Two-factor authentication is already enabled');
    }
    if (!row.two_factor_pending_secret_encrypted) {
      throw new BadRequestException('No pending 2FA setup found. Please start setup again.');
    }

    const pendingSecret = decryptTotpSecret(row.two_factor_pending_secret_encrypted);
    const check = verifyTotp(pendingSecret, cleanCode, {
      window: 2,
      lastUsedStep: row.two_factor_last_used_step,
    });
    if (!check.valid) {
      logSecurityEvent('2fa_enable_failed', { userId }, 'warn');
      throw new BadRequestException('Invalid or expired verification code');
    }

    const recoveryCodes = generateRecoveryCodes(DEFAULT_RECOVERY_CODE_COUNT);
    const confirmedAt = new Date();

    await withOrmTransaction(async (transaction) => {
      const [updated] = await UserTwoFactor.update(
        {
          two_factor_enabled: true,
          two_factor_secret_encrypted: row.two_factor_pending_secret_encrypted,
          two_factor_pending_secret_encrypted: null,
          two_factor_confirmed_at: confirmedAt,
          two_factor_last_used_step: check.matchedStep,
        },
        {
          where: {
            user_id: userId,
            two_factor_enabled: false,
            two_factor_pending_secret_encrypted: row.two_factor_pending_secret_encrypted,
          },
          transaction,
        },
      );
      if (updated === 0) {
        throw new BadRequestException('2FA setup state changed concurrently. Please try again.');
      }

      await UserRecoveryCode.destroy({ where: { user_id: userId }, transaction });
      await UserRecoveryCode.bulkCreate(
        recoveryCodes.map((rc) => ({
          user_id: userId,
          code_hash: hashRecoveryCode(rc),
        })),
        { transaction },
      );
    });

    logSecurityEvent('2fa_enabled', { userId });
    this._notifySecurityChange(userId, 'enabled').catch(() => {});

    return {
      enabled: true,
      confirmedAt,
      recoveryCodes,
      remainingRecoveryCodes: recoveryCodes.length,
      message:
        'Two-factor authentication enabled. Save these 10 recovery codes in a safe place — they will not be shown again.',
    };
  }

  // ---------------------------------------------------------------------------
  // Second-Factor Verification (TOTP with Atomic Replay Protection & Recovery)
  // ---------------------------------------------------------------------------

  async verifySecondFactor(userId, { code, recoveryCode } = {}) {
    const row = await UserTwoFactor.findByPk(userId);
    if (!row || !row.two_factor_enabled || !row.two_factor_secret_encrypted) {
      throw new BadRequestException('Two-factor authentication is not enabled');
    }

    if (code !== undefined && code !== null && String(code).trim() !== '') {
      const cleanCode = String(code).replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanCode)) {
        logSecurityEvent('2fa_verify_failed', { userId, method: 'totp', reason: 'format' }, 'warn');
        throw new UnauthorizedException('Invalid 6-digit verification code');
      }

      const secret = decryptTotpSecret(row.two_factor_secret_encrypted);
      const check = verifyTotp(secret, cleanCode, {
        window: 2,
        lastUsedStep: row.two_factor_last_used_step,
      });
      if (!check.valid) {
        logSecurityEvent('2fa_verify_failed', { userId, method: 'totp' }, 'warn');
        throw new UnauthorizedException('Invalid or already-used 2FA code');
      }

      // Atomic replay & concurrency guard: only advance two_factor_last_used_step if still NULL or < matchedStep
      const [affected] = await UserTwoFactor.update(
        { two_factor_last_used_step: check.matchedStep },
        {
          where: {
            user_id: userId,
            two_factor_enabled: true,
            [Op.or]: [
              { two_factor_last_used_step: { [Op.is]: null } },
              { two_factor_last_used_step: { [Op.lt]: check.matchedStep } },
            ],
          },
        },
      );
      if (affected === 0) {
        logSecurityEvent('2fa_replay_blocked', { userId }, 'high');
        throw new UnauthorizedException('This 2FA code has already been used');
      }

      return { method: 'totp' };
    }

    if (recoveryCode !== undefined && recoveryCode !== null && String(recoveryCode).trim() !== '') {
      const candidates = await UserRecoveryCode.findAll({
        where: { user_id: userId, used_at: { [Op.is]: null } },
        attributes: ['id', 'code_hash'],
      });
      for (const candidate of candidates) {
        if (verifyRecoveryCode(recoveryCode, candidate.code_hash)) {
          const [consumed] = await UserRecoveryCode.update(
            { used_at: new Date() },
            { where: { id: candidate.id, used_at: { [Op.is]: null } } },
          );
          if (consumed > 0) {
            const remaining = await UserRecoveryCode.count({
              where: { user_id: userId, used_at: { [Op.is]: null } },
            });
            // Never log the actual recovery code
            logSecurityEvent(
              '2fa_recovery_code_used',
              { userId, remainingRecoveryCodes: remaining },
              'warn',
            );
            this._notifySecurityChange(userId, 'recovery_used', { remaining }).catch(() => {});
            return { method: 'recovery_code', remainingRecoveryCodes: remaining };
          }
        }
      }
      logSecurityEvent('2fa_verify_failed', { userId, method: 'recovery_code' }, 'warn');
      throw new UnauthorizedException('Invalid or already-used recovery code');
    }

    throw new BadRequestException('A 6-digit authenticator code or recovery code is required');
  }

  // ---------------------------------------------------------------------------
  // MFA Login Challenge Lifecycle (Short-Lived, Bound, Single-Use, Attempt-Limited)
  // ---------------------------------------------------------------------------

  async createMfaChallenge(user, { authMethod = 'password', ip = null, userAgent = null } = {}) {
    const challengeId = crypto.randomUUID();
    const now = Date.now();
    const record = {
      challengeId,
      userId: user.id,
      authMethod,
      ip,
      userAgent,
      attempts: 0,
      maxAttempts: MFA_CHALLENGE_MAX_ATTEMPTS,
      createdAt: now,
      expiresAt: now + MFA_CHALLENGE_TTL_SEC * 1000,
    };

    await this._storeChallenge(challengeId, record);

    const mfaToken = jwt.sign(
      {
        sub: user.id,
        jti: challengeId,
        type: 'mfa_challenge',
        auth_method: authMethod,
      },
      getJwtSecret(),
      {
        algorithm: JWT_ALGORITHM,
        expiresIn: `${MFA_CHALLENGE_TTL_SEC}s`,
        issuer: getJwtIssuer(),
        audience: getJwtAudience(),
      },
    );

    logSecurityEvent('auth_2fa_challenge_issued', {
      userId: user.id,
      username: user.username,
      authMethod,
    });

    return {
      mfaToken,
      expiresIn: MFA_CHALLENGE_TTL_SEC,
      challengeId,
    };
  }

  async verifyAndConsumeMfaChallenge(
    mfaToken,
    { code, recoveryCode, requireMethod = null } = {},
  ) {
    if (!mfaToken || typeof mfaToken !== 'string') {
      throw new BadRequestException('MFA challenge token is required');
    }

    let payload;
    try {
      payload = jwt.verify(mfaToken, getJwtSecret(), {
        algorithms: [JWT_ALGORITHM],
        issuer: getJwtIssuer(),
        audience: getJwtAudience(),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired 2FA challenge token');
    }

    if (!payload || payload.type !== 'mfa_challenge' || !payload.sub || !payload.jti) {
      throw new UnauthorizedException('Invalid 2FA challenge token');
    }

    const record = await this._getChallenge(payload.jti);
    if (!record || record.userId !== payload.sub || record.expiresAt <= Date.now()) {
      await this._deleteChallenge(payload.jti);
      throw new UnauthorizedException('Invalid or expired 2FA challenge');
    }

    if (record.attempts >= record.maxAttempts) {
      await this._deleteChallenge(payload.jti);
      logSecurityEvent(
        '2fa_challenge_locked',
        { userId: payload.sub, challengeId: payload.jti },
        'high',
      );
      throw new HttpException(
        'Too many failed two-factor verification attempts. Please sign in again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (requireMethod === 'totp' && (!code || !String(code).trim())) {
      throw new BadRequestException('A 6-digit authenticator code is required');
    }
    if (requireMethod === 'recovery' && (!recoveryCode || !String(recoveryCode).trim())) {
      throw new BadRequestException('A recovery code is required');
    }

    let verification;
    try {
      verification = await this.verifySecondFactor(payload.sub, {
        code: requireMethod === 'recovery' ? undefined : code,
        recoveryCode: requireMethod === 'totp' ? undefined : recoveryCode,
      });
    } catch (err) {
      const nextAttempts = record.attempts + 1;
      if (nextAttempts >= record.maxAttempts) {
        await this._deleteChallenge(payload.jti);
        logSecurityEvent(
          '2fa_challenge_exhausted',
          { userId: payload.sub, attempts: nextAttempts },
          'high',
        );
        throw new HttpException(
          'Too many failed two-factor verification attempts. Please sign in again.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await this._storeChallenge(payload.jti, { ...record, attempts: nextAttempts });
      throw err;
    }

    // Atomically consume the challenge so it can never be reused
    const consumed = await this._consumeChallenge(payload.jti);
    if (!consumed) {
      logSecurityEvent('2fa_challenge_replay_blocked', { userId: payload.sub }, 'high');
      throw new UnauthorizedException('This 2FA challenge has already been used');
    }

    return {
      userId: payload.sub,
      method: verification.method,
      authMethod: payload.auth_method || record.authMethod || 'password',
      remainingRecoveryCodes: verification.remainingRecoveryCodes,
    };
  }

  // ---------------------------------------------------------------------------
  // Recovery Code Regeneration & Disabling 2FA
  // ---------------------------------------------------------------------------

  /**
   * Regenerate 10 recovery codes (invalidates all previous codes).
   * Requires password reauthentication (for password accounts) and current TOTP verification.
   */
  async regenerateRecoveryCodes(userId, payload) {
    const password = typeof payload === 'string' ? payload : payload?.password;
    const code = typeof payload === 'object' ? payload?.code : undefined;

    await this._assertReauthentication(userId, { password, code, requireTotp: true });

    const enabled = await this.isEnabled(userId);
    if (!enabled) {
      throw new BadRequestException('Enable 2FA before generating recovery codes');
    }

    const recoveryCodes = generateRecoveryCodes(DEFAULT_RECOVERY_CODE_COUNT);
    await withOrmTransaction(async (transaction) => {
      await UserRecoveryCode.destroy({ where: { user_id: userId }, transaction });
      await UserRecoveryCode.bulkCreate(
        recoveryCodes.map((rc) => ({
          user_id: userId,
          code_hash: hashRecoveryCode(rc),
        })),
        { transaction },
      );
    });

    logSecurityEvent('2fa_recovery_codes_regenerated', { userId });
    this._notifySecurityChange(userId, 'recovery_regenerated').catch(() => {});

    return {
      recoveryCodes,
      remainingRecoveryCodes: recoveryCodes.length,
      message: 'New recovery codes generated. All previous recovery codes are now invalid.',
    };
  }

  /**
   * Disable 2FA (requires password reauthentication for password accounts AND current TOTP/recovery code).
   */
  async disable(userId, { password, code, recoveryCode } = {}) {
    await this._assertReauthentication(userId, {
      password,
      code,
      recoveryCode,
      requireTotp: true,
    });

    await withOrmTransaction(async (transaction) => {
      await UserTwoFactor.destroy({ where: { user_id: userId }, transaction });
      await UserRecoveryCode.destroy({ where: { user_id: userId }, transaction });
    });

    logSecurityEvent('2fa_disabled', { userId }, 'warn');
    this._notifySecurityChange(userId, 'disabled').catch(() => {});

    return {
      disabled: true,
      enabled: false,
      message: 'Two-factor authentication has been disabled.',
    };
  }

  // ---------------------------------------------------------------------------
  // Internal Helpers
  // ---------------------------------------------------------------------------

  async _assertReauthentication(userId, { password, code, recoveryCode, requireTotp = true } = {}) {
    const user = await User.findByPk(userId, { attributes: ['id', 'password'] });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Local-password accounts must verify their current password
    if (user.password) {
      if (!password || typeof password !== 'string') {
        throw new UnauthorizedException('Current password is required to perform this action');
      }
      const match = await bcrypt.compare(password, user.password);
      if (!match) {
        logSecurityEvent('2fa_reauth_failed', { userId }, 'warn');
        throw new UnauthorizedException('Incorrect password');
      }
    }

    if (requireTotp) {
      await this.verifySecondFactor(userId, { code, recoveryCode });
    }
  }

  async _notifySecurityChange(userId, action, meta = {}) {
    if (process.env.NODE_ENV === 'test') return;
    const user = await User.findByPk(userId, {
      attributes: ['id', 'username', 'email'],
    });
    if (!user || !user.email) return;

    const safeName = escapeHtml(user.username || 'User');
    const copy = {
      enabled: {
        subject: 'Two-Factor Authentication Enabled on Your Account',
        heading: 'Two-Factor Authentication Enabled',
        body: 'Two-factor authentication (TOTP) was just enabled on your account. Make sure you have saved your 10 emergency recovery codes in a secure location.',
      },
      disabled: {
        subject: 'Two-Factor Authentication Disabled on Your Account',
        heading: 'Two-Factor Authentication Disabled',
        body: 'Two-factor authentication (TOTP) was disabled on your account. If you did not make this change, reset your password immediately and contact support.',
      },
      recovery_regenerated: {
        subject: 'Your 2FA Recovery Codes Were Regenerated',
        heading: 'Recovery Codes Regenerated',
        body: 'A new set of 10 two-factor authentication recovery codes was generated for your account. All previous recovery codes have been invalidated.',
      },
      recovery_used: {
        subject: 'A 2FA Recovery Code Was Used to Sign In',
        heading: 'Recovery Code Used',
        body: `One of your single-use two-factor authentication recovery codes was just used to sign in. You have ${Number(meta.remaining || 0)} recovery codes remaining. If this was not you, change your password immediately.`,
      },
    }[action];

    if (!copy) return;

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #222; background: #fff; border-radius: 10px; border: 1px solid #eaeaea;">
        <h2 style="color: #111; margin-top: 0;">${copy.heading}</h2>
        <p>Hello <strong>${safeName}</strong>,</p>
        <p>${copy.body}</p>
        <p style="color: #666; font-size: 13px; margin-top: 20px;">Timestamp: ${new Date().toISOString()}</p>
      </div>
    `;

    await sendEmail({
      to: user.email,
      subject: copy.subject,
      html,
      text: `Hello ${user.username || 'User'}, ${copy.body}`,
    });
  }

  async _storeChallenge(challengeId, record) {
    const key = `mfa:challenge:${challengeId}`;
    const ttlSec = Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000));
    const redis = getReadyRedis();
    if (redis) {
      try {
        await redis.set(key, JSON.stringify(record), 'EX', ttlSec);
        return;
      } catch {
        // Fallback to in-memory
      }
    }
    memoryMfaChallenges.set(key, record);
  }

  async _getChallenge(challengeId) {
    const key = `mfa:challenge:${challengeId}`;
    const redis = getReadyRedis();
    if (redis) {
      try {
        const raw = await redis.get(key);
        return raw ? JSON.parse(raw) : null;
      } catch {
        // Fallback
      }
    }
    return memoryMfaChallenges.get(key) || null;
  }

  async _deleteChallenge(challengeId) {
    const key = `mfa:challenge:${challengeId}`;
    const redis = getReadyRedis();
    if (redis) {
      try {
        await redis.del(key);
      } catch {
        // Fallback
      }
    }
    memoryMfaChallenges.delete(key);
  }

  async _consumeChallenge(challengeId) {
    const key = `mfa:challenge:${challengeId}`;
    const redis = getReadyRedis();
    if (redis) {
      try {
        const deleted = await redis.del(key);
        return deleted > 0;
      } catch {
        // Fallback
      }
    }
    return memoryMfaChallenges.delete(key);
  }

  /**
   * Test helper to clear in-memory MFA challenge state between test runs.
   */
  static clearChallengeStore() {
    memoryMfaChallenges.clear();
  }
}
