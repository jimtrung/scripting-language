import { Injectable, Dependencies, HttpException, HttpStatus } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { query, withTransaction, isUuid } from '../database/pool';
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
const ACCESS_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const REFRESH_TOKEN_TTL_MS = 168 * 60 * 60 * 1000; // 168 hours = 7 days
const DEMO_AVATAR_URL =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=256&h=256&q=80';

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

// Demo accounts that used to be seeded in memory. They are inserted into the
// database once, idempotently, so existing sample logins keep working.
const DEMO_USERS = [
  { username: 'aretha', plainPassword: 'NF', isPremium: true, role: 'listener' },
  { username: 'fenton', plainPassword: 'joh316', isPremium: false, role: 'listener' },
  { username: 'afif', plainPassword: 'jboss4', isPremium: false, role: 'listener' },
  { username: 'luuk', plainPassword: 'AMI_SW', isPremium: true, role: 'listener' },
  { username: 'elmo', plainPassword: 'CISSUS', isPremium: true, role: 'listener' },
  { username: 'johanna', plainPassword: 'leviton', isPremium: true, role: 'listener' },
  { username: 'bambie', plainPassword: '123123', isPremium: false, role: 'listener' },
  { username: 'moon', plainPassword: '456', isPremium: false, role: 'listener' },
  { username: 'meriann', plainPassword: '1', isPremium: false, role: 'listener' },
  { username: 'walley', plainPassword: 'HPOFFICE DATA', isPremium: false, role: 'listener' },
  { username: 'nettie', plainPassword: '?award', isPremium: false, role: 'listener' },
  { username: 'zain', plainPassword: 'changeonfirstlogin', isPremium: false, role: 'listener' },
  { username: 'admin', plainPassword: 'adminpassword', isPremium: true, role: 'admin' },
  { username: 'moderator', plainPassword: 'modpassword', isPremium: true, role: 'moderator' },
  { username: 'artist_jane', plainPassword: 'password123', isPremium: true, role: 'artist' },
];

const USER_FIELDS = `
  id, username, email, role, provider, token,
  is_verified, is_premium, created_at, updated_at
`;

@Injectable()
@Dependencies(TwoFactorService, SessionService)
export class AuthService {
  constructor(twoFactorService, sessionService) {
    this._seedPromise = null;
    this.twoFactorService = twoFactorService || new TwoFactorService();
    this.sessionService = sessionService || new SessionService();
  }

  async onModuleInit() {
    if (process.env.NODE_ENV === 'production') {
      return;
    }
    try {
      await this._seedDemoUsers();
    } catch (err) {
      console.error('[AuthService] Could not seed demo users:', err.message);
    }
  }

  // -----------------------------------------------------------------------
  // Auth
  // -----------------------------------------------------------------------

  /**
   * Register a new user and create an associated profile.
   */
  async signup(username, email, password) {
    if (!username || !email || !password) {
      throw new HttpException(
        'username, email and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    validateStrongPassword(password);

    const existing = await query(
      'SELECT username, email FROM users WHERE username = $1 OR email = $2',
      [username, email],
    );

    if (existing.rows.some((row) => row.username === username)) {
      throw new HttpException('Username already exists', HttpStatus.CONFLICT);
    }
    if (existing.rows.some((row) => row.email === email)) {
      throw new HttpException('Email already exists', HttpStatus.CONFLICT);
    }

    const skipVerification = process.env.SKIP_EMAIL_VERIFICATION === 'true';
    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    let user;
    try {
      user = await withTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO users (username, email, password, role, provider, is_verified, is_premium)
           VALUES ($1, $2, $3, 'listener', 'local', $4, FALSE)
           RETURNING ${USER_FIELDS}`,
          [username, email, hashedPassword, skipVerification],
        );

        const created = inserted.rows[0];

        await client.query(
          `INSERT INTO profiles (user_id, name, avatar_url)
           VALUES ($1, $2, NULL)`,
          [created.id, username],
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

      // Dispatch OTP email asynchronously so signup responds immediately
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

  /**
   * Authenticate an existing user by username + password.
   * If TOTP 2FA is enabled, returns a short-lived MFA challenge token instead of session tokens.
   */
  async signin(username, password, meta = {}) {
    if (!username || typeof username !== 'string' || !username.trim()) {
      throw new HttpException('Username is required', HttpStatus.BAD_REQUEST);
    }
    if (password === undefined || password === null || password === '') {
      throw new HttpException('Password is required', HttpStatus.BAD_REQUEST);
    }

    if (process.env.NODE_ENV !== 'production') {
      await this._seedDemoUsers();
    }

    const result = await query('SELECT * FROM users WHERE username = $1', [
      username,
    ]);
    const foundUser = result.rows[0];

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
      const mfaToken = jwt.sign(
        { sub: foundUser.id, type: 'mfa_challenge' },
        getJwtSecret(),
        { algorithm: JWT_ALGORITHM, expiresIn: '5m' },
      );
      logSecurityEvent('auth_2fa_challenge_issued', {
        userId: foundUser.id,
        username: foundUser.username,
      });
      return {
        requires_two_factor: true,
        mfa_token: mfaToken,
        message: 'Two-factor authentication code is required.',
      };
    }

    return this.issueSessionForUser(foundUser, meta);
  }

  /**
   * Complete a 2FA login challenge using either a 6-digit TOTP code or a single-use recovery code.
   */
  async completeTwoFactorLogin(mfaToken, { code, recoveryCode } = {}, meta = {}) {
    if (!mfaToken || typeof mfaToken !== 'string') {
      throw new HttpException('MFA challenge token is required', HttpStatus.BAD_REQUEST);
    }

    let payload;
    try {
      payload = jwt.verify(mfaToken, getJwtSecret(), {
        algorithms: [JWT_ALGORITHM],
      });
    } catch {
      throw new HttpException('Invalid or expired 2FA challenge token', HttpStatus.UNAUTHORIZED);
    }

    if (!payload || payload.type !== 'mfa_challenge' || !payload.sub) {
      throw new HttpException('Invalid 2FA challenge token', HttpStatus.UNAUTHORIZED);
    }

    const user = await this._findUserById(payload.sub);
    await this.twoFactorService.verifySecondFactor(user.id, { code, recoveryCode });

    logSecurityEvent('auth_2fa_login_completed', {
      userId: user.id,
      username: user.username,
    });

    return this.issueSessionForUser(user, meta);
  }

  /**
   * Issue access & refresh tokens and track the refresh-token session family.
   */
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
      // Do not break login if session tracking table is not yet migrated in legacy test mocks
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

  /**
   * Issue a fresh access_token and rotate the refresh_token given a valid signed refresh JWT.
   * Detects refresh-token reuse and revokes the entire session family if compromised.
   */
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

    const tokenQuery = jti
      ? 'SELECT * FROM refresh_tokens WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expired_at > now()'
      : 'SELECT * FROM refresh_tokens WHERE (token = $1 OR token = $2) AND user_id = $3 AND revoked_at IS NULL AND expired_at > now()';
    const params = jti ? [jti, userId] : [hashedRefresh, refreshToken, userId];

    const tokenRes = await query(tokenQuery, params);
    const existingRow = tokenRes.rows[0];
    if (!existingRow) {
      // Check if this revoked token belongs to a tracked session family -> revoke entire family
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

    // Rotate refresh token: revoke the used token and issue a new one
    await query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [
      existingRow.id,
    ]);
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

  /**
   * Revoke refresh tokens and active sessions on logout.
   */
  async logout(refreshToken, userId) {
    if (refreshToken) {
      try {
        const payload = jwt.decode(refreshToken);
        if (payload && payload.jti) {
          await query(
            'UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1',
            [payload.jti],
          );
        } else {
          await query(
            'UPDATE refresh_tokens SET revoked_at = now() WHERE token = $1 OR token = $2',
            [hashTokenSha256(refreshToken), refreshToken],
          );
        }
      } catch (_) {}
      await this.sessionService.revokeByRefreshToken(refreshToken);
    }
    if (userId && isUuid(userId)) {
      await query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [userId],
      );
      await this.sessionService.revokeAllUserSessions(userId, 'logout');
    }
    return { message: 'Logged out successfully' };
  }

  /**
   * Verify a user's email address using the 6-digit OTP stored in Redis,
   * mark the account verified, and issue session tokens.
   */
  async verifyEmail(email, otp) {
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }
    const cleanOtp = String(otp || '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      throw new HttpException('A valid 6-digit OTP is required', HttpStatus.BAD_REQUEST);
    }

    const normalizedEmail = email.trim().toLowerCase();
    const userRes = await query(
      `SELECT ${USER_FIELDS} FROM users WHERE LOWER(email) = $1`,
      [normalizedEmail],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new HttpException('Invalid or expired verification code', HttpStatus.BAD_REQUEST);
    }

    if (user.is_verified) {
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
        { userId: user.id, error: err.message },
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
        { userId: user.id, reason: check.reason },
        'warn',
      );
      const msg =
        check.reason === 'too_many_attempts'
          ? 'Too many failed verification attempts. Please request a new code.'
          : 'Invalid or expired verification code';
      throw new HttpException(msg, HttpStatus.BAD_REQUEST);
    }

    const updatedRes = await query(
      `UPDATE users
       SET is_verified = TRUE, updated_at = now()
       WHERE id = $1
       RETURNING ${USER_FIELDS}`,
      [user.id],
    );
    const verifiedUser = updatedRes.rows[0];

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

  /**
   * Resend a fresh 6-digit OTP stored in Redis (with 60s cooldown).
   */
  async resendVerificationEmail(email) {
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }

    const normalizedEmail = email.trim().toLowerCase();

    let cooldown = 0;
    try {
      cooldown = await getResendCooldown(normalizedEmail);
    } catch (err) {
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

    const userRes = await query(
      `SELECT ${USER_FIELDS} FROM users WHERE LOWER(email) = $1`,
      [normalizedEmail],
    );
    const user = userRes.rows[0];

    if (user && !user.is_verified) {
      const otp = generateOtp();
      await storeEmailOtp(user.email, otp);
      // Dispatch OTP email asynchronously so resend responds immediately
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

  /**
   * Request a password reset link for the provided email.
   */
  async forgotPassword(email) {
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }

    const normalizedEmail = email.trim().toLowerCase();
    const result = await query(
      'SELECT id, username, email FROM users WHERE LOWER(email) = $1',
      [normalizedEmail],
    );
    const user = result.rows[0];

    // Generic safe response to protect account enumeration
    if (!user) {
      return {
        message: 'If that email address is in our database, we will send you an email to reset your password.',
      };
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashTokenSha256(resetToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    // Invalidate previous pending tokens for this user
    await query(
      'UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
      [user.id],
    );

    await query(
      `INSERT INTO password_resets (user_id, email, token, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [user.id, user.email, tokenHash, expiresAt],
    );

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

    // Dispatch reset email asynchronously so forgot-password responds immediately
    sendEmail({
      to: user.email,
      subject: 'Reset your password',
      html,
    }).catch((err) => {
      console.warn('[AuthService] Could not send reset email:', err.message);
    });

    logSecurityEvent('auth_password_reset_requested', { userId: user.id });

    // Never expose resetToken or resetUrl in HTTP responses
    return {
      message: 'If that email address is in our database, we will send you an email to reset your password.',
    };
  }

  /**
   * Reset user password using the token sent via email.
   */
  async resetPassword(token, newPassword) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      throw new HttpException('Reset token is required', HttpStatus.BAD_REQUEST);
    }
    validateStrongPassword(newPassword);

    const tokenHash = hashTokenSha256(token.trim());
    const result = await query(
      `SELECT * FROM password_resets
       WHERE token = $1 AND used_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC LIMIT 1`,
      [tokenHash],
    );

    const resetRecord = result.rows[0];
    if (!resetRecord) {
      throw new HttpException(
        'Invalid or expired password reset token',
        HttpStatus.BAD_REQUEST,
      );
    }

    const hashedPassword = await bcrypt.hash(newPassword, SALT_ROUNDS);

    await withTransaction(async (client) => {
      await client.query(
        'UPDATE users SET password = $1, updated_at = now() WHERE id = $2',
        [hashedPassword, resetRecord.user_id],
      );

      await client.query(
        'UPDATE password_resets SET used_at = now() WHERE id = $1',
        [resetRecord.id],
      );

      await client.query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [resetRecord.user_id],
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

  /**
   * Return the user object for the given userId (sans password).
   */
  async me(userId) {
    return this._findUserById(userId, USER_FIELDS);
  }

  /**
   * Return the profile for the authenticated user.
   */
  async getProfile(userId) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const result = await query(
      `SELECT u.id, u.username, u.email, u.role, u.is_verified, u.is_premium,
              u.created_at AS user_created_at, u.updated_at AS user_updated_at,
              p.name, p.avatar_url,
              p.created_at AS profile_created_at,
              p.updated_at AS profile_updated_at,
              a.id AS artist_id,
              a.bio AS artist_bio,
              a.genre AS artist_genre,
              (SELECT count(*)::int FROM user_follow_artists f WHERE f.artist_id = a.id) AS followers,
              (SELECT count(*)::int FROM user_follow_artists f2 WHERE f2.user_id = u.id) AS following,
              (SELECT count(*)::int FROM playlists pl WHERE pl.owner_id = u.id) AS playlists
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       LEFT JOIN artists a ON a.user_id = u.id
       WHERE u.id = $1`,
      [userId],
    );

    const user = result.rows[0];
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    return {
      id: user.id,
      user_id: user.id,
      artist_id: user.artist_id || null,
      username: user.username,
      name: user.name || user.username,
      email: user.email,
      avatar_url: user.avatar_url,
      bio: user.artist_bio || undefined,
      genre: user.artist_genre || undefined,
      is_verified: user.is_verified,
      is_premium: user.is_premium,
      role: user.role,
      followers: Number(user.followers || 0),
      following: Number(user.following || 0),
      playlists: Number(user.playlists || 0),
      created_at: user.profile_created_at || user.user_created_at,
      updated_at: user.profile_updated_at || user.user_updated_at,
    };
  }

  /**
   * Return a profile by username (public endpoint).
   * Falls back to matching an artist by normalized name slug or artist UUID
   * when no user account has that exact username.
   */
  async getProfileByUsername(username) {
    const result = await query('SELECT id FROM users WHERE username = $1', [
      username,
    ]);

    const targetUser = result.rows[0];
    if (targetUser) {
      return this.getProfile(targetUser.id);
    }

    const normalizedSlug = String(username || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');

    const artistRes = await query(
      `SELECT a.id, a.name, a.avatar_url, a.is_verified, a.user_id,
              a.created_at, a.updated_at,
              COUNT(f.user_id)::int AS followers
       FROM artists a
       LEFT JOIN user_follow_artists f ON f.artist_id = a.id
       WHERE LOWER(REGEXP_REPLACE(a.name, '[^a-zA-Z0-9]', '', 'g')) = $1
          OR a.id::text = $2
       GROUP BY a.id
       LIMIT 1`,
      [normalizedSlug, String(username || '')],
    );

    const artist = artistRes.rows[0];
    if (!artist) {
      throw new HttpException('Profile not found', HttpStatus.NOT_FOUND);
    }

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
      avatar_url: resolveStoredAvatar(artist.name, artist.avatar_url),
      is_verified: Boolean(artist.is_verified),
      is_premium: false,
      role: 'artist',
      followers: artist.followers || 0,
      following: 0,
      playlists: 0,
      created_at: artist.created_at,
      updated_at: artist.updated_at,
    };
  }

  /**
   * Update the authenticated user's profile (name and/or avatar).
   */
  async updateProfile(userId, { name, avatar } = {}) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const exists = await query('SELECT 1 FROM users WHERE id = $1', [userId]);
    if (!exists.rowCount) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const nameProvided = name !== undefined;
    const avatarProvided = avatar !== undefined;

    await query(
      `INSERT INTO profiles (user_id, name, avatar_url)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE
       SET name = CASE WHEN $4::boolean THEN EXCLUDED.name ELSE profiles.name END,
           avatar_url = CASE WHEN $5::boolean THEN EXCLUDED.avatar_url ELSE profiles.avatar_url END,
           updated_at = now()`,
      [
        userId,
        nameProvided ? name : null,
        avatarProvided ? avatar : null,
        nameProvided,
        avatarProvided,
      ],
    );

    return this.getProfile(userId);
  }

  /**
   * Handle Google OAuth sign-in or auto-registration.
   */
  async googleSignIn(googleProfile) {
    const email = googleProfile.email || 'user.google@gmail.com';
    const name =
      googleProfile.name || googleProfile.username || email.split('@')[0];

    const result = await query('SELECT * FROM users WHERE email = $1', [email]);
    let foundUser = result.rows[0];

    if (!foundUser) {
      const baseUsername = name
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32) || 'google_user';

      foundUser = await this._createOAuthUser(
        baseUsername,
        name,
        email,
        googleProfile.avatar_url,
      );
    }

    const access_token = this._generateToken(foundUser);
    const refresh_token = await this._generateRefreshToken(foundUser);

    return {
      access_token,
      refresh_token,
      user: {
        id: foundUser.id,
        username: foundUser.username,
        email: foundUser.email,
        role: foundUser.role,
        is_premium: foundUser.is_premium,
      },
    };
  }

  // -----------------------------------------------------------------------
  // Helpers (private)
  // -----------------------------------------------------------------------

  async _findUserById(userId, fields = USER_FIELDS) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const result = await query(
      `SELECT ${fields} FROM users WHERE id = $1`,
      [userId],
    );

    if (!result.rows[0]) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    return result.rows[0];
  }

  async _createOAuthUser(baseUsername, name, email, avatarUrl) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const username =
        attempt === 0
          ? baseUsername
          : `${baseUsername}_${crypto.randomBytes(2).toString('hex')}`;

      try {
        return await withTransaction(async (client) => {
          const inserted = await client.query(
            `INSERT INTO users (username, email, password, role, provider, is_verified, is_premium)
             VALUES ($1, $2, NULL, 'listener', 'google', TRUE, FALSE)
             RETURNING *`,
            [username, email],
          );

          const created = inserted.rows[0];

          await client.query(
            `INSERT INTO profiles (user_id, name, avatar_url)
             VALUES ($1, $2, $3)`,
            [created.id, name, avatarUrl || null],
          );

          return created;
        });
      } catch (err) {
        if (err.code === '23505' && err.constraint === 'users_email_key') {
          validateStrongPassword(password);

    const existing = await query(
            'SELECT * FROM users WHERE email = $1',
            [email],
          );
          if (existing.rows[0]) {
            return existing.rows[0];
          }
        }
        if (err.code === '23505' && err.constraint === 'users_username_key') {
          continue;
        }
        throw err;
      }
    }

    throw new HttpException(
      'Unable to create Google account',
      HttpStatus.CONFLICT,
    );
  }

  async _seedDemoUsers() {
    if (!this._seedPromise) {
      this._seedPromise = this._runDemoSeed().catch((err) => {
        // Allow a later attempt if the database was temporarily unavailable.
        this._seedPromise = null;
        throw err;
      });
    }

    return this._seedPromise;
  }

  async _runDemoSeed() {
    const usernames = DEMO_USERS.map((user) => user.username);
    const existing = await query(
      'SELECT id, username FROM users WHERE username = ANY($1::text[])',
      [usernames],
    );
    const existingByUsername = new Map(
      existing.rows.map((row) => [row.username, row]),
    );

    for (const demo of DEMO_USERS) {
      const email = `${demo.username}@example.com`;
      let user = existingByUsername.get(demo.username);

      if (!user) {
        const hashedPassword = await bcrypt.hash(
          demo.plainPassword,
          SALT_ROUNDS,
        );

        const inserted = await query(
          `INSERT INTO users (username, email, password, role, provider, is_verified, is_premium)
           VALUES ($1, $2, $3, $4, 'local', TRUE, $5)
           ON CONFLICT DO NOTHING
           RETURNING id, username`,
          [
            demo.username,
            email,
            hashedPassword,
            demo.role,
            demo.isPremium,
          ],
        );

        user = inserted.rows[0];

        if (!user) {
          const fallback = await query(
            'SELECT id, username FROM users WHERE username = $1 OR email = $2 LIMIT 1',
            [demo.username, email],
          );
          user = fallback.rows[0];
        }
      }

      if (!user) {
        continue;
      }

      const name =
        demo.username.charAt(0).toUpperCase() + demo.username.slice(1);

      await query(
        `INSERT INTO profiles (user_id, name, avatar_url)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO NOTHING`,
        [user.id, name, DEMO_AVATAR_URL],
      );
    }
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
    await query(
      `INSERT INTO refresh_tokens (id, user_id, token, expired_at)
       VALUES ($1, $2, $3, $4)`,
      [id, user.id, tokenHash, new Date(Date.now() + REFRESH_TOKEN_TTL_MS)],
    );

    return token;
  }

  _handleDuplicateKey(err) {
    if (err && err.code === '23505') {
      if (err.constraint === 'users_email_key') {
        throw new HttpException('Email already exists', HttpStatus.CONFLICT);
      }
      if (err.constraint === 'users_username_key') {
        throw new HttpException('Username already exists', HttpStatus.CONFLICT);
      }
      throw new HttpException('Username or email already exists', HttpStatus.CONFLICT);
    }
    throw err;
  }
}
