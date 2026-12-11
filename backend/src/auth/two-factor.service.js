import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { Op, withOrmTransaction } from '../database/orm';
import { User, UserTwoFactor, UserRecoveryCode } from '../database/models';
import {
  generateBase32Secret,
  verifyTotp,
  buildOtpAuthUri,
  encryptTotpSecret,
  decryptTotpSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  verifyRecoveryCode,
} from '../security/totp';
import { logSecurityEvent } from '../security/security-logger';

function isMissingTableError(err) {
  return Boolean(err && (err.code === '42P01' || err.parent?.code === '42P01'));
}

@Injectable()
export class TwoFactorService {
  async isEnabled(userId) {
    try {
      const row = await UserTwoFactor.findByPk(userId, {
        attributes: ['is_enabled'],
      });
      return Boolean(row?.is_enabled);
    } catch (err) {
      if (isMissingTableError(err)) return false;
      throw err;
    }
  }

  async getStatus(userId) {
    const [tf, remaining] = await Promise.all([
      UserTwoFactor.findByPk(userId, {
        attributes: ['is_enabled', 'enrolled_at'],
      }),
      UserRecoveryCode.count({
        where: { user_id: userId, used_at: { [Op.is]: null } },
      }),
    ]);

    return {
      enabled: Boolean(tf?.is_enabled),
      enrolledAt: tf?.enrolled_at || null,
      remainingRecoveryCodes: remaining || 0,
    };
  }

  /**
   * Step 1 of 2FA enrollment: generate a fresh encrypted TOTP secret and otpauth URI.
   * Does NOT enable 2FA until the user verifies a valid OTP in verifyAndEnable().
   */
  async beginSetup(userId) {
    const user = await User.findByPk(userId, {
      attributes: ['id', 'username', 'email'],
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const secret = generateBase32Secret(20);
    const encrypted = encryptTotpSecret(secret);
    const otpauthUri = buildOtpAuthUri({
      secret,
      accountName: user.email || user.username,
      issuer: process.env.TOTP_ISSUER || 'Resonance',
    });

    await UserTwoFactor.upsert({
      user_id: userId,
      secret_encrypted: encrypted,
      is_enabled: false,
      last_used_step: null,
    });

    logSecurityEvent('2fa_setup_initiated', { userId });

    return {
      secret,
      otpauthUri,
      qrCodeUrl: `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(otpauthUri)}`,
    };
  }

  /**
   * Step 2 of 2FA enrollment: verify a live OTP before activating 2FA,
   * record last_used_step for replay protection, and return 8 single-use recovery codes once.
   */
  async verifyAndEnable(userId, code) {
    const row = await UserTwoFactor.findByPk(userId);
    if (!row) {
      throw new BadRequestException('2FA setup has not been initiated');
    }
    if (row.is_enabled) {
      throw new BadRequestException('2FA is already enabled');
    }

    const secret = decryptTotpSecret(row.secret_encrypted);
    const check = verifyTotp(secret, code, { lastUsedStep: row.last_used_step });
    if (!check.valid) {
      logSecurityEvent('2fa_enable_failed', { userId }, 'warn');
      throw new BadRequestException('Invalid verification code');
    }

    const recoveryCodes = generateRecoveryCodes(8);

    await withOrmTransaction(async (transaction) => {
      await UserTwoFactor.update(
        {
          is_enabled: true,
          enrolled_at: new Date(),
          last_used_step: check.matchedStep,
        },
        { where: { user_id: userId }, transaction },
      );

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

    return {
      enabled: true,
      recoveryCodes,
      message: 'Two-factor authentication enabled. Save these recovery codes in a safe place.',
    };
  }

  /**
   * Verify either a live TOTP code (with atomic replay protection) or a single-use recovery code.
   */
  async verifySecondFactor(userId, { code, recoveryCode } = {}) {
    const row = await UserTwoFactor.findByPk(userId);
    if (!row || !row.is_enabled) {
      throw new BadRequestException('Two-factor authentication is not enabled');
    }

    if (code) {
      const secret = decryptTotpSecret(row.secret_encrypted);
      const check = verifyTotp(secret, code, { lastUsedStep: row.last_used_step });
      if (!check.valid) {
        logSecurityEvent('2fa_verify_failed', { userId, method: 'totp' }, 'warn');
        throw new UnauthorizedException('Invalid or already-used 2FA code');
      }

      // Atomic replay guard: only advance last_used_step if it is still NULL or < matchedStep
      const [affected] = await UserTwoFactor.update(
        { last_used_step: check.matchedStep },
        {
          where: {
            user_id: userId,
            [Op.or]: [
              { last_used_step: { [Op.is]: null } },
              { last_used_step: { [Op.lt]: check.matchedStep } },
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

    if (recoveryCode) {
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
            logSecurityEvent('2fa_recovery_code_used', { userId }, 'warn');
            return { method: 'recovery_code' };
          }
        }
      }
      logSecurityEvent('2fa_verify_failed', { userId, method: 'recovery_code' }, 'warn');
      throw new UnauthorizedException('Invalid recovery code');
    }

    throw new BadRequestException('A 2FA code or recovery code is required');
  }

  /**
   * Regenerate recovery codes (requires password re-authentication; invalidates all previous codes).
   */
  async regenerateRecoveryCodes(userId, payload) {
    const password = typeof payload === 'string' ? payload : payload?.password;
    const code = typeof payload === 'object' ? payload?.code : undefined;

    await this._assertPasswordReauth(userId, password);
    const enabled = await this.isEnabled(userId);
    if (!enabled) {
      throw new BadRequestException('Enable 2FA before generating recovery codes');
    }
    if (code) {
      await this.verifySecondFactor(userId, { code });
    }

    const recoveryCodes = generateRecoveryCodes(8);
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
    return { recoveryCodes };
  }

  /**
   * Disable 2FA (requires password re-authentication AND valid OTP or recovery code).
   */
  async disable(userId, { password, code, recoveryCode } = {}) {
    await this._assertPasswordReauth(userId, password);
    await this.verifySecondFactor(userId, { code, recoveryCode });

    await withOrmTransaction(async (transaction) => {
      await UserTwoFactor.destroy({ where: { user_id: userId }, transaction });
      await UserRecoveryCode.destroy({ where: { user_id: userId }, transaction });
    });

    logSecurityEvent('2fa_disabled', { userId }, 'warn');
    return { disabled: true, enabled: false, message: 'Two-factor authentication has been disabled.' };
  }

  async _assertPasswordReauth(userId, password) {
    if (!password) {
      throw new UnauthorizedException('Current password is required to perform this action');
    }
    const user = await User.findByPk(userId, { attributes: ['id', 'password'] });
    if (!user || !user.password) {
      throw new UnauthorizedException('Password re-authentication failed');
    }
    const match = await bcrypt.compare(String(password), user.password);
    if (!match) {
      logSecurityEvent('2fa_reauth_failed', { userId }, 'warn');
      throw new UnauthorizedException('Incorrect password');
    }
  }
}
