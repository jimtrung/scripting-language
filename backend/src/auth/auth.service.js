import { Injectable, Dependencies, HttpException, HttpStatus } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  Profile,
  Artist,
  Playlist,
  UserFollowArtist,
  RefreshToken,
  PasswordReset,
} from '../database/models';
import { parseOptionalTimestamp } from '../database/timestamp';
import { sendEmail } from './mailer';
import {
  generateOtp,
  storeEmailOtp,
  verifyEmailOtp,
  getResendCooldown,
} from './otp-store';
import {
  getJwtSecret,
  getJwtIssuer,
  getJwtAudience,
  JWT_ALGORITHM,
} from './jwt-auth.guard';
import { escapeHtml } from '../security/file-validation';
import { logSecurityEvent } from '../security/security-logger';
import { resolveStoredAvatar } from '../artist/artist-image';
import { TwoFactorService } from './two-factor.service';
import { SessionService } from './session.service';

const SALT_ROUNDS = Math.max(Number.parseInt(process.env.BCRYPT_ROUNDS || '12', 10) || 12, 10);
const ACCESS_TOKEN_EXPIRES_IN = '2h';
const REFRESH_TOKEN_EXPIRES_IN = '168h';
const REFRESH_TOKEN_TTL_MS = 168 * 60 * 60 * 1000; // 168 hours = 7 days

const SAFE_USER_ATTRIBUTES = [
  'id',
  'username',
  'email',
  'role',
  'provider',
  'token',
  'is_verified',
  'is_premium',
  'created_at',
  'updated_at',
];

function hashTokenSha256(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function validateStrongPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new HttpException(
      'Password must be between 8 and 128 characters',
      HttpStatus.BAD_REQUEST,
    );
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new HttpException(
      'Password must include at least one letter and one number',
      HttpStatus.BAD_REQUEST,
    );
  }
}

@Injectable()
@Dependencies(TwoFactorService, SessionService)
export class AuthService {
  constructor(twoFactorService, sessionService) {
    this.twoFactorService = twoFactorService || new TwoFactorService();
    this.sessionService = sessionService || new SessionService();
  }

  // -----------------------------------------------------------------------
  // Auth
  // -----------------------------------------------------------------------

  async signup(username, email, password, createdAt = null) {
    if (!username || !email || !password) {
      throw new HttpException(
        'username, email and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    validateStrongPassword(password);

    const existing = await User.findAll({
      where: {
        [Op.or]: [{ username }, { email }],
      },
      attributes: ['username', 'email'],
    });

    if (existing.some((row) => row.username === username)) {
      throw new HttpException('Username already exists', HttpStatus.CONFLICT);
    }
    if (existing.some((row) => row.email === email)) {
      throw new HttpException('Email already exists', HttpStatus.CONFLICT);
    }

    const skipVerification = process.env.SKIP_EMAIL_VERIFICATION === 'true';
    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    const resolvedCreatedAt = parseOptionalTimestamp(createdAt);
    const now = resolvedCreatedAt ? new Date(resolvedCreatedAt) : new Date();

    let user;
    try {
      user = await withOrmTransaction(async (transaction) => {
        const createdModel = await User.create(
          {
            username,
            email,
            password: hashedPassword,
            role: 'listener',
            provider: 'local',
            is_verified: skipVerification,
            is_premium: false,
            created_at: now,
            updated_at: now,
          },
          { transaction },
        );

        const created = createdModel.get({ plain: true });

        await Profile.create(
          {
            user_id: created.id,
            name: username,
            avatar_url: null,
            created_at: now,
            updated_at: now,
          },
          { transaction },
        );

        return created;
      });
    } catch (err) {
      this._handleDuplicateKey(err);
    }

    if (!skipVerification) {
      const otp = generateOtp();
      try {
        await storeEmailOtp(user.email, otp);
      } catch (err) {
        logSecurityEvent(
          'auth_otp_redis_error',
          { userId: user.id, error: err.message },
          'high',
        );
        throw new HttpException(
          'Verification service (Redis) is currently unavailable. Please try again later.',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }

      this._sendVerificationOtpEmail(user, otp)
        .then((mailRes) => {
          logSecurityEvent('auth_signup_verification_sent', {
            userId: user.id,
            username: user.username,
            delivered: mailRes.delivered,
          });
        })
        .catch((err) => {
          logSecurityEvent(
            'auth_signup_verification_email_error',
            { userId: user.id, error: err.message },
            'warn',
          );
        });

      return {
        requires_verification: true,
        email: user.email,
        message:
          'Account created. Please verify your email with the 6-digit OTP sent to your inbox.',
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          is_verified: false,
          is_premium: user.is_premium,
        },
      };
    }

    logSecurityEvent('auth_signup_success', {
      userId: user.id,
      username: user.username,
    });

    return {
      access_token: this._generateToken(user),
      refresh_token: await this._generateRefreshToken(user),
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        is_verified: true,
        is_premium: user.is_premium,
      },
    };
  }

  async signin(username, password, meta = {}) {
    if (!username || typeof username !== 'string' || !username.trim()) {
      throw new HttpException('Username is required', HttpStatus.BAD_REQUEST);
    }
    if (password === undefined || password === null || password === '') {
      throw new HttpException('Password is required', HttpStatus.BAD_REQUEST);
    }

    const foundModel = await User.findOne({ where: { username } });
    const foundUser = foundModel
      ? typeof foundModel.get === 'function'
        ? foundModel.get({ plain: true })
        : foundModel
      : null;

    if (!foundUser || !foundUser.password) {
      logSecurityEvent(
        'auth_signin_failed',
        { username, reason: 'invalid_credentials' },
        'warn',
      );
      throw new HttpException('Invalid credentials', HttpStatus.UNAUTHORIZED);
    }

    const passwordMatch = await bcrypt.compare(password, foundUser.password);
    if (!passwordMatch) {
      logSecurityEvent(
        'auth_signin_failed',
        { userId: foundUser.id, username, reason: 'invalid_credentials' },
        'warn',
      );
      throw new HttpException('Invalid credentials', HttpStatus.UNAUTHORIZED);
    }

    if (
      !foundUser.is_verified &&
      process.env.SKIP_EMAIL_VERIFICATION !== 'true'
    ) {
      logSecurityEvent(
        'auth_signin_unverified',
        { userId: foundUser.id, username: foundUser.username },
        'warn',
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          code: 'EMAIL_NOT_VERIFIED',
          email: foundUser.email,
          message: 'Please verify your email address before signing in.',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const twoFactorEnabled = await this.twoFactorService.isEnabled(foundUser.id);
    if (twoFactorEnabled) {
      const challenge = await this.twoFactorService.createMfaChallenge(foundUser, {
        authMethod: 'password',
        ip: meta.ip || null,
        userAgent: meta.userAgent || null,
      });
      return {
        requires_two_factor: true,
        mfa_token: challenge.mfaToken,
        expires_in: challenge.expiresIn,
        message: 'Two-factor authentication code is required.',
      };
    }

    return this.issueSessionForUser(foundUser, meta);
  }

  async handlePostOAuthLogin(user, provider, meta = {}) {
    const twoFactorEnabled = await this.twoFactorService.isEnabled(user.id);
    if (twoFactorEnabled) {
      const challenge = await this.twoFactorService.createMfaChallenge(user, {
        authMethod: `oauth:${provider}`,
        ip: meta.ip || null,
        userAgent: meta.userAgent || null,
      });
      return {
        requires_two_factor: true,
        mfa_token: challenge.mfaToken,
        expires_in: challenge.expiresIn,
      };
    }

    const session = await this.issueSessionForUser(user, meta);
    return {
      requires_two_factor: false,
      session,
    };
  }

  async completeTwoFactorLogin(
    mfaToken,
    { code, recoveryCode, requireMethod = null } = {},
    meta = {},
  ) {
    const verified = await this.twoFactorService.verifyAndConsumeMfaChallenge(
      mfaToken,
      { code, recoveryCode, requireMethod },
    );

    const user = await this._findUserById(verified.userId);

    logSecurityEvent('auth_2fa_login_completed', {
      userId: user.id,
      username: user.username,
      method: verified.method,
      authMethod: verified.authMethod,
    });

    const session = await this.issueSessionForUser(user, meta);
    if (verified.remainingRecoveryCodes !== undefined) {
      session.remaining_recovery_codes = verified.remainingRecoveryCodes;
    }
    return session;
  }

  async issueSessionForUser(user, meta = {}) {
    const access_token = this._generateToken(user);
    const refresh_token = await this._generateRefreshToken(user);

    try {
      await this.sessionService.createSession({
        userId: user.id,
        refreshToken: refresh_token,
        ipAddress: meta.ip || null,
        userAgent: meta.userAgent || null,
      });
    } catch (err) {
      if (err && err.code !== '42P01') {
        console.warn('[AuthService] Session tracking skipped:', err.message);
      }
    }

    logSecurityEvent('auth_signin_success', {
      userId: user.id,
      username: user.username,
      role: user.role,
    });

    return {
      access_token,
      refresh_token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        is_premium: user.is_premium,
      },
    };
  }

  async refresh(refreshToken, meta = {}) {
    if (!refreshToken || typeof refreshToken !== 'string') {
      throw new HttpException('Refresh token is required', HttpStatus.UNAUTHORIZED);
    }

    let payload;
    try {
      payload = jwt.verify(refreshToken, getJwtSecret(), {
        algorithms: [JWT_ALGORITHM],
      });
    } catch {
      logSecurityEvent('auth_refresh_failed', { reason: 'invalid_jwt' }, 'warn');
      throw new HttpException('Invalid or expired refresh token', HttpStatus.UNAUTHORIZED);
    }

    if (!payload || payload.type !== 'refresh' || !payload.sub) {
      logSecurityEvent('auth_refresh_failed', { reason: 'wrong_token_type' }, 'warn');
      throw new HttpException('Invalid refresh token', HttpStatus.UNAUTHORIZED);
    }

    const userId = payload.sub;
    const jti = payload.jti;
    const hashedRefresh = hashTokenSha256(refreshToken);

    const tokenWhere = jti
      ? {
          id: jti,
          user_id: userId,
          revoked_at: null,
          expired_at: { [Op.gt]: new Date() },
        }
      : {
          token: { [Op.in]: [hashedRefresh, refreshToken] },
          user_id: userId,
          revoked_at: null,
          expired_at: { [Op.gt]: new Date() },
        };

    const existingRow = await RefreshToken.findOne({ where: tokenWhere });
    if (!existingRow) {
      try {
        await this.sessionService.rotateSession({
          oldRefreshToken: refreshToken,
          newRefreshToken: 'revoked',
          userId,
          ipAddress: meta.ip || null,
          userAgent: meta.userAgent || null,
        });
      } catch (_) {}
      logSecurityEvent(
        'auth_refresh_failed',
        { userId, reason: 'revoked_or_unknown' },
        'warn',
      );
      throw new HttpException('Invalid or revoked refresh token', HttpStatus.UNAUTHORIZED);
    }

    const user = await this._findUserById(userId);
    const access_token = this._generateToken(user);

    await existingRow.update({ revoked_at: new Date() });
    const nextRefreshToken = await this._generateRefreshToken(user);

    await this.sessionService.rotateSession({
      oldRefreshToken: refreshToken,
      newRefreshToken: nextRefreshToken,
      userId,
      ipAddress: meta.ip || null,
      userAgent: meta.userAgent || null,
    });

    return {
      access_token,
      refresh_token: nextRefreshToken,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        is_premium: user.is_premium,
      },
    };
  }

  async logout(refreshToken, userId) {
    if (refreshToken) {
      try {
        const payload = jwt.decode(refreshToken);
        if (payload && payload.jti) {
          await RefreshToken.update(
            { revoked_at: new Date() },
            { where: { id: payload.jti } },
          );
        } else {
          await RefreshToken.update(
            { revoked_at: new Date() },
            { where: { token: { [Op.in]: [hashTokenSha256(refreshToken), refreshToken] } } },
          );
        }
      } catch (_) {}
      await this.sessionService.revokeByRefreshToken(refreshToken);
    }
    if (userId && isUuid(userId)) {
      await RefreshToken.update(
        { revoked_at: new Date() },
        { where: { user_id: userId, revoked_at: null } },
      );
      await this.sessionService.revokeAllUserSessions(userId, 'logout');
    }
    return { message: 'Logged out successfully' };
  }

  async verifyEmail(email, otp) {
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }
    const cleanOtp = String(otp || '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      throw new HttpException('A valid 6-digit OTP is required', HttpStatus.BAD_REQUEST);
    }

    const normalizedEmail = email.trim().toLowerCase();
    const userModel = await User.findOne({
      where: { email: { [Op.iLike]: normalizedEmail } },
      attributes: SAFE_USER_ATTRIBUTES,
    });
    if (!userModel) {
      throw new HttpException('Invalid or expired verification code', HttpStatus.BAD_REQUEST);
    }

    if (userModel.is_verified) {
      return {
        verified: true,
        message: 'Email is already verified. Please sign in.',
      };
    }

    let check;
    try {
      check = await verifyEmailOtp(normalizedEmail, cleanOtp);
    } catch (err) {
      logSecurityEvent(
        'auth_otp_redis_error',
        { userId: userModel.id, error: err.message },
        'high',
      );
      throw new HttpException(
        'Verification service (Redis) is currently unavailable. Please try again later.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (!check.valid) {
      logSecurityEvent(
        'auth_email_verify_failed',
        { userId: userModel.id, reason: check.reason },
        'warn',
      );
      const msg =
        check.reason === 'too_many_attempts'
          ? 'Too many failed verification attempts. Please request a new code.'
          : 'Invalid or expired verification code';
      throw new HttpException(msg, HttpStatus.BAD_REQUEST);
    }

    await userModel.update({ is_verified: true, updated_at: new Date() });
    const verifiedUser = userModel.get({ plain: true });

    const twoFactorEnabled = await this.twoFactorService.isEnabled(verifiedUser.id);
    if (twoFactorEnabled) {
      const challenge = await this.twoFactorService.createMfaChallenge(verifiedUser, {
        authMethod: 'verify_email',
      });
      return {
        verified: true,
        requires_two_factor: true,
        mfa_token: challenge.mfaToken,
        expires_in: challenge.expiresIn,
        message: 'Email verified. Two-factor authentication code is required to sign in.',
      };
    }

    const access_token = this._generateToken(verifiedUser);
    const refresh_token = await this._generateRefreshToken(verifiedUser);

    logSecurityEvent('auth_email_verified', {
      userId: verifiedUser.id,
      username: verifiedUser.username,
    });

    return {
      verified: true,
      message: 'Email verified successfully.',
      access_token,
      refresh_token,
      user: {
        id: verifiedUser.id,
        username: verifiedUser.username,
        email: verifiedUser.email,
        role: verifiedUser.role,
        is_verified: true,
        is_premium: verifiedUser.is_premium,
      },
    };
  }

  async resendVerificationEmail(email) {
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }

    const normalizedEmail = email.trim().toLowerCase();

    let cooldown = 0;
    try {
      cooldown = await getResendCooldown(normalizedEmail);
    } catch {
      throw new HttpException(
        'Verification service (Redis) is currently unavailable. Please try again later.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (cooldown > 0) {
      throw new HttpException(
        `Please wait ${cooldown}s before requesting a new verification code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await User.findOne({
      where: { email: { [Op.iLike]: normalizedEmail } },
      attributes: SAFE_USER_ATTRIBUTES,
    });

    if (user && !user.is_verified) {
      const otp = generateOtp();
      await storeEmailOtp(user.email, otp);
      this._sendVerificationOtpEmail(user, otp)
        .then((mailRes) => {
          logSecurityEvent('auth_verification_resent', {
            userId: user.id,
            delivered: mailRes.delivered,
          });
        })
        .catch((err) => {
          logSecurityEvent(
            'auth_verification_resend_error',
            { userId: user.id, error: err.message },
            'warn',
          );
        });
    }

    return {
      message:
        'If that email address is registered and unverified, a verification code has been sent.',
    };
  }

  async _sendVerificationOtpEmail(user, otp) {
    const safeUsername = escapeHtml(user.username);
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #222; background: #fff; border-radius: 10px; border: 1px solid #eaeaea;">
        <h2 style="color: #111; margin-top: 0;">Verify Your Email Address</h2>
        <p>Hello <strong>${safeUsername}</strong>,</p>
        <p>Use the 6-digit verification code below to activate your account:</p>
        <div style="margin: 24px 0; padding: 16px; text-align: center; background: #f4f4f5; border-radius: 8px; letter-spacing: 8px; font-size: 30px; font-weight: 700; font-family: monospace; color: #111;">
          ${otp}
        </div>
        <p style="color: #666; font-size: 13px;">This code expires in <strong>10 minutes</strong>. If you did not sign up, you can ignore this email.</p>
      </div>
    `;
    const text = `Hello ${user.username}, your verification code is: ${otp}. It expires in 10 minutes.`;
    return sendEmail({
      to: user.email,
      subject: 'Your Email Verification Code',
      html,
      text,
    });
  }

  async forgotPassword(email) {
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({
      where: { email: { [Op.iLike]: normalizedEmail } },
      attributes: ['id', 'username', 'email'],
    });

    if (!user) {
      return {
        message: 'If that email address is in our database, we will send you an email to reset your password.',
      };
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashTokenSha256(resetToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await PasswordReset.update(
      { used_at: new Date() },
      { where: { user_id: user.id, used_at: null } },
    );

    await PasswordReset.create({
      user_id: user.id,
      email: user.email,
      token: tokenHash,
      expires_at: expiresAt,
    });

    const frontendUrl =
      process.env.FRONTEND_URL ||
      process.env.APP_BASE_URL ||
      'http://localhost:5173';
    const resetUrl = `${frontendUrl.replace(/\/$/, '')}/reset-password?token=${resetToken}`;
    const safeUsername = escapeHtml(user.username);

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #222; background: #fff; border-radius: 8px; border: 1px solid #eaeaea;">
        <h2 style="color: #10b981; margin-top: 0;">Reset Your Password</h2>
        <p>Hello <strong>${safeUsername}</strong>,</p>
        <p>We received a request to reset the password for your account. You can reset your password by clicking the button below:</p>
        <p style="margin: 28px 0; text-align: center;">
          <a href="${resetUrl}" style="background-color: #10b981; color: #ffffff; padding: 12px 28px; text-decoration: none; border-radius: 9999px; font-weight: bold; display: inline-block;">
            Reset Password
          </a>
        </p>
        <p style="color: #666; font-size: 14px;">Or copy and paste this link into your browser:</p>
        <p style="word-break: break-all; font-size: 13px; color: #10b981;">
          <a href="${resetUrl}" style="color: #10b981;">${resetUrl}</a>
        </p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;" />
        <p style="color: #999; font-size: 12px; margin-bottom: 0;">
          This link will expire in 1 hour. If you did not make this request, you can safely ignore this email.
        </p>
      </div>
    `;

    sendEmail({
      to: user.email,
      subject: 'Reset your password',
      html,
    }).catch((err) => {
      console.warn('[AuthService] Could not send reset email:', err.message);
    });

    logSecurityEvent('auth_password_reset_requested', { userId: user.id });

    return {
      message: 'If that email address is in our database, we will send you an email to reset your password.',
    };
  }

  async resetPassword(token, newPassword) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      throw new HttpException('Reset token is required', HttpStatus.BAD_REQUEST);
    }
    validateStrongPassword(newPassword);

    const tokenHash = hashTokenSha256(token.trim());
    const resetRecord = await PasswordReset.findOne({
      where: {
        token: tokenHash,
        used_at: null,
        expires_at: { [Op.gt]: new Date() },
      },
      order: [['created_at', 'DESC']],
    });

    if (!resetRecord) {
      throw new HttpException(
        'Invalid or expired password reset token',
        HttpStatus.BAD_REQUEST,
      );
    }

    const hashedPassword = await bcrypt.hash(newPassword, SALT_ROUNDS);

    await withOrmTransaction(async (transaction) => {
      await User.update(
        { password: hashedPassword, updated_at: new Date() },
        { where: { id: resetRecord.user_id }, transaction },
      );

      await resetRecord.update({ used_at: new Date() }, { transaction });

      await RefreshToken.update(
        { revoked_at: new Date() },
        { where: { user_id: resetRecord.user_id, revoked_at: null }, transaction },
      );
    });

    await this.sessionService.revokeAllUserSessions(
      resetRecord.user_id,
      'password_changed',
    );

    return {
      message: 'Password has been reset successfully. Please sign in with your new password.',
    };
  }

  // -----------------------------------------------------------------------
  // User / Profile
  // -----------------------------------------------------------------------

  async me(userId) {
    return this._findUserById(userId);
  }

  async getProfile(userId) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const userModel = await User.findByPk(userId, {
      attributes: [
        'id',
        'username',
        'email',
        'role',
        'is_verified',
        'is_premium',
        'created_at',
        'updated_at',
      ],
      include: [
        { model: Profile, as: 'profile' },
        { model: Artist, as: 'artist' },
      ],
    });

    if (!userModel) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const user = userModel.get({ plain: true });
    const profile = user.profile || null;
    const artist = user.artist || null;

    const [followers, following, playlists] = await Promise.all([
      artist
        ? UserFollowArtist.count({ where: { artist_id: artist.id } })
        : Promise.resolve(0),
      UserFollowArtist.count({ where: { user_id: user.id } }),
      Playlist.count({ where: { owner_id: user.id } }),
    ]);

    return {
      id: user.id,
      user_id: user.id,
      artist_id: artist?.id || null,
      username: user.username,
      name: profile?.name || user.username,
      email: user.email,
      avatar_url: profile?.avatar_url || artist?.avatar_url || null,
      bio: profile?.bio ?? artist?.bio ?? undefined,
      genre: artist?.genre || undefined,
      is_verified: user.is_verified,
      is_premium: user.is_premium,
      role: user.role,
      followers: Number(followers || 0),
      following: Number(following || 0),
      playlists: Number(playlists || 0),
      created_at: profile?.created_at || user.created_at,
      updated_at: profile?.updated_at || user.updated_at,
    };
  }

  async getProfileByUsername(username) {
    const targetUser = await User.findOne({
      where: { username },
      attributes: ['id'],
    });
    if (targetUser) {
      return this.getProfile(targetUser.id);
    }

    const normalizedSlug = String(username || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');

    let artistModel = null;
    if (isUuid(username)) {
      artistModel = await Artist.findByPk(username, {
        include: [{ model: User, as: 'user', include: [{ model: Profile, as: 'profile' }] }],
      });
    }

    if (!artistModel) {
      const allArtists = await Artist.findAll({
        include: [{ model: User, as: 'user', include: [{ model: Profile, as: 'profile' }] }],
      });
      artistModel = allArtists.find(
        (a) =>
          String(a.name || '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '') === normalizedSlug,
      );
    }

    if (!artistModel) {
      throw new HttpException('Profile not found', HttpStatus.NOT_FOUND);
    }

    const artist = artistModel.get({ plain: true });
    const profileAvatar = artist.user?.profile?.avatar_url || null;
    const avatarUrl = profileAvatar || artist.avatar_url;

    const [followers, following, playlists] = await Promise.all([
      UserFollowArtist.count({ where: { artist_id: artist.id } }),
      artist.user_id
        ? UserFollowArtist.count({ where: { user_id: artist.user_id } })
        : Promise.resolve(0),
      artist.user_id
        ? Playlist.count({ where: { owner_id: artist.user_id, is_public: true } })
        : Promise.resolve(0),
    ]);

    const artistSlug =
      (artist.name || 'artist').toLowerCase().replace(/[^a-z0-9]/g, '') ||
      'artist';

    return {
      id: artist.id,
      artist_id: artist.id,
      user_id: artist.user_id || artist.id,
      username: artistSlug,
      name: artist.name,
      email: null,
      avatar_url: resolveStoredAvatar(artist.name, avatarUrl),
      bio: artist.bio || undefined,
      genre: artist.genre || undefined,
      is_verified: Boolean(artist.is_verified),
      is_premium: false,
      role: 'artist',
      followers: Number(followers || 0),
      following: Number(following || 0),
      playlists: Number(playlists || 0),
      created_at: artist.created_at,
      updated_at: artist.updated_at,
    };
  }

  async updateProfile(userId, { name, bio, avatar } = {}) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const exists = await User.findByPk(userId, { attributes: ['id'] });
    if (!exists) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const [profile, created] = await Profile.findOrCreate({
      where: { user_id: userId },
      defaults: {
        user_id: userId,
        name: name !== undefined ? name : null,
        bio: bio !== undefined ? bio : null,
        avatar_url: avatar !== undefined ? avatar : null,
      },
    });

    if (!created) {
      const patch = { updated_at: new Date() };
      if (name !== undefined) patch.name = name;
      if (bio !== undefined) patch.bio = bio;
      if (avatar !== undefined) patch.avatar_url = avatar;
      await profile.update(patch);
    }

    if (avatar !== undefined) {
      await Artist.update(
        { avatar_url: avatar, updated_at: new Date() },
        { where: { user_id: userId } },
      );
    }

    return this.getProfile(userId);
  }

  // -----------------------------------------------------------------------
  // Helpers (private)
  // -----------------------------------------------------------------------

  async _findUserById(userId) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const user = await User.findByPk(userId, {
      attributes: SAFE_USER_ATTRIBUTES,
    });

    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    return typeof user.get === 'function' ? user.get({ plain: true }) : user;
  }

  _generateToken(user) {
    return jwt.sign(
      {
        sub: user.id,
        role: user.role,
        username: user.username,
        email: user.email,
        type: 'access',
      },
      getJwtSecret(),
      {
        algorithm: JWT_ALGORITHM,
        expiresIn: ACCESS_TOKEN_EXPIRES_IN,
        issuer: getJwtIssuer(),
        audience: getJwtAudience(),
      },
    );
  }

  async _generateRefreshToken(user) {
    const id = crypto.randomUUID();
    const token = jwt.sign(
      { sub: user.id, jti: id, type: 'refresh' },
      getJwtSecret(),
      {
        algorithm: JWT_ALGORITHM,
        expiresIn: REFRESH_TOKEN_EXPIRES_IN,
        issuer: getJwtIssuer(),
        audience: getJwtAudience(),
      },
    );

    const tokenHash = hashTokenSha256(token);
    await RefreshToken.create({
      id,
      user_id: user.id,
      token: tokenHash,
      expired_at: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    });

    return token;
  }

  _handleDuplicateKey(err) {
    const pgCode = err?.original?.code || err?.parent?.code || err?.code;
    const constraint = err?.original?.constraint || err?.parent?.constraint || err?.constraint;
    if (pgCode === '23505' || err?.name === 'SequelizeUniqueConstraintError') {
      if (constraint === 'users_email_key') {
        throw new HttpException('Email already exists', HttpStatus.CONFLICT);
      }
      if (constraint === 'users_username_key') {
        throw new HttpException('Username already exists', HttpStatus.CONFLICT);
      }
      throw new HttpException('Username or email already exists', HttpStatus.CONFLICT);
    }
    throw err;
  }
}
