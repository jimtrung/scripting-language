import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Query,
  Body,
  Req,
  Res,
  HttpException,
  HttpStatus,
  HttpCode,
} from '@nestjs/common';
import path from 'path';
import crypto from 'crypto';
import { AuthService } from './auth.service';
import { TwoFactorService } from './two-factor.service';
import { OAuthService } from './oauth.service';
import { extractUserId, requireAuth } from './jwt-auth.guard';
import { ImageOptimizationService } from '../storage/image-optimization.service';
import { CaptchaService } from '../security/captcha.service';
import { validateImageUpload } from '../security/file-validation';
import { getClientIp } from '../security/security-logger';
import {
  CSRF_COOKIE_NAME,
  setCsrfCookie,
} from '../security/csrf.middleware';

const ACCESS_TOKEN_MAX_AGE = 2 * 60 * 60 * 1000; // 2 hours
const REFRESH_TOKEN_MAX_AGE = 168 * 60 * 60 * 1000; // 168 hours (7 days)
const MFA_CHALLENGE_MAX_AGE = 5 * 60 * 1000; // 5 minutes
const MFA_CHALLENGE_COOKIE_NAME = 'mfa_challenge';

function buildCookieOptions(maxAge, { httpOnly = true } = {}) {
  const isProd = process.env.NODE_ENV === 'production';
  const opts = {
    maxAge,
    httpOnly,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  };
  if (process.env.COOKIE_DOMAIN) {
    opts.domain = process.env.COOKIE_DOMAIN;
  }
  return opts;
}

function setAuthCookies(res, accessToken, refreshToken) {
  if (!res || typeof res.cookie !== 'function') return;
  if (accessToken) {
    res.cookie('access_token', accessToken, buildCookieOptions(ACCESS_TOKEN_MAX_AGE, { httpOnly: true }));
  }
  if (refreshToken) {
    res.cookie('refresh_token', refreshToken, buildCookieOptions(REFRESH_TOKEN_MAX_AGE, { httpOnly: true }));
  }
  setCsrfCookie(res);
}

function clearAuthCookies(res) {
  if (!res || typeof res.clearCookie !== 'function') return;
  const clearOpts = { path: '/' };
  if (process.env.COOKIE_DOMAIN) {
    clearOpts.domain = process.env.COOKIE_DOMAIN;
  }
  res.clearCookie('access_token', clearOpts);
  res.clearCookie('refresh_token', clearOpts);
  res.clearCookie(CSRF_COOKIE_NAME, clearOpts);
  res.clearCookie(MFA_CHALLENGE_COOKIE_NAME, clearOpts);
}

function setMfaChallengeCookie(res, mfaToken) {
  if (!res || typeof res.cookie !== 'function' || !mfaToken) return;
  res.cookie(
    MFA_CHALLENGE_COOKIE_NAME,
    mfaToken,
    buildCookieOptions(MFA_CHALLENGE_MAX_AGE, { httpOnly: true }),
  );
}

function clearMfaChallengeCookie(res) {
  if (!res || typeof res.clearCookie !== 'function') return;
  const clearOpts = { path: '/' };
  if (process.env.COOKIE_DOMAIN) {
    clearOpts.domain = process.env.COOKIE_DOMAIN;
  }
  res.clearCookie(MFA_CHALLENGE_COOKIE_NAME, clearOpts);
}

@Controller('auth')
@Dependencies(
  AuthService,
  ImageOptimizationService,
  TwoFactorService,
  OAuthService,
  CaptchaService,
)
export class AuthController {
  constructor(
    authService,
    imageOptimizationService,
    twoFactorService,
    oauthService,
    captchaService,
  ) {
    this.authService = authService;
    this.imageOptimizationService =
      imageOptimizationService || new ImageOptimizationService();
    this.twoFactorService = twoFactorService || new TwoFactorService();
    this.oauthService = oauthService || new OAuthService();
    this.captchaService = captchaService || new CaptchaService();
  }

  /**
   * POST /auth/signup
   */
  @Post('signup')
  @Bind(Req(), Body(), Res({ passthrough: true }))
  async signup(req, body, res) {
    const { username, email, password } = body || {};
    if (!username || !email || !password) {
      throw new HttpException(
        'username, email and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    await this.captchaService.verify(
      this.captchaService.extractToken(req, body),
      { remoteIp: getClientIp(req), expectedAction: 'signup', idempotencyKey: req?.requestId },
    );
    const createdAt = body?.created_at || body?.createdAt || null;
    const result = await this.authService.signup(username, email, password, createdAt);
    if (result.access_token || result.refresh_token) {
      setAuthCookies(res, result.access_token, result.refresh_token);
    }
    return result;
  }

  /**
   * POST /auth/register (alias for signup from README)
   */
  @Post('register')
  @Bind(Req(), Body(), Res({ passthrough: true }))
  async register(req, body, res) {
    return this.signup(req, body, res);
  }

  /**
   * POST /auth/signin
   */
  @Post('signin')
  @Bind(Req(), Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async signin(req, body, res) {
    const { username, password } = body || {};
    const remoteIp = getClientIp(req);
    const meta = {
      ip: remoteIp,
      userAgent: req?.headers?.['user-agent'] || null,
    };

    const requiresCaptcha = await this.captchaService.isLoginCaptchaRequired(
      username,
      remoteIp,
    );
    if (requiresCaptcha) {
      await this.captchaService.verify(
        this.captchaService.extractToken(req, body),
        { remoteIp, expectedAction: 'login', idempotencyKey: req?.requestId },
      );
    }

    let result;
    try {
      result = await this.authService.signin(username, password, meta);
    } catch (err) {
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status;
      if (status === HttpStatus.UNAUTHORIZED) {
        const failure = await this.captchaService.recordFailedLogin(username, remoteIp);
        if (failure.captchaRequired) {
          const baseMessage =
            typeof err?.getResponse === 'function'
              ? (err.getResponse()?.message || err.message)
              : err?.message || 'Invalid credentials';
          throw new HttpException(
            {
              statusCode: HttpStatus.UNAUTHORIZED,
              message: baseMessage,
              code: 'CAPTCHA_REQUIRED',
              captchaRequired: true,
              failedAttempts: failure.count,
            },
            HttpStatus.UNAUTHORIZED,
          );
        }
      }
      throw err;
    }

    await this.captchaService.clearFailedLogin(username, remoteIp);
    if (result.access_token || result.refresh_token) {
      setAuthCookies(res, result.access_token, result.refresh_token);
    }
    return result;
  }

  /**
   * POST /auth/login (alias for signin from README)
   */
  @Post('login')
  @Bind(Req(), Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async login(req, body, res) {
    return this.signin(req, body, res);
  }

  /**
   * POST /auth/logout
   */
  @Post('logout')
  @Bind(Req(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async logout(req, res) {
    const refreshToken =
      req?.cookies?.refresh_token ||
      req?.body?.refresh_token ||
      req?.body?.refreshToken;
    const userId = extractUserId(req);
    clearAuthCookies(res);
    return this.authService.logout(refreshToken, userId);
  }

  /**
   * GET /auth/refresh
   */
  @Get('refresh')
  @Bind(Req(), Res({ passthrough: true }))
  async refreshGet(req, res) {
    return this._handleRefresh(req, res);
  }

  /**
   * POST /auth/refresh
   */
  @Post('refresh')
  @Bind(Req(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async refreshPost(req, res) {
    return this._handleRefresh(req, res);
  }

  async _handleRefresh(req, res) {
    const refreshToken =
      req?.cookies?.refresh_token ||
      req?.body?.refresh_token ||
      req?.body?.refreshToken;

    if (!refreshToken) {
      throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
    }

    const meta = {
      ip: getClientIp(req),
      userAgent: req?.headers?.['user-agent'] || null,
    };
    const result = await this.authService.refresh(refreshToken, meta);
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
  }

  /**
   * POST /auth/forgot-password
   */
  @Post('forgot-password')
  @Bind(Req(), Body())
  @HttpCode(HttpStatus.OK)
  async forgotPassword(req, body) {
    const email = body?.email;
    if (!email) {
      throw new HttpException('Email is required', HttpStatus.BAD_REQUEST);
    }
    await this.captchaService.verify(
      this.captchaService.extractToken(req, body),
      { remoteIp: getClientIp(req), expectedAction: 'forgot_password', idempotencyKey: req?.requestId },
    );
    return this.authService.forgotPassword(email);
  }

  /**
   * POST /auth/reset-password
   */
  @Post('reset-password')
  @Bind(Req(), Body())
  @HttpCode(HttpStatus.OK)
  async resetPassword(req, body) {
    const { token, password } = body || {};
    if (!token || !password) {
      throw new HttpException(
        'token and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    await this.captchaService.verify(
      this.captchaService.extractToken(req, body),
      { remoteIp: getClientIp(req), expectedAction: 'reset_password', idempotencyKey: req?.requestId },
    );
    return this.authService.resetPassword(token, password);
  }

  /**
   * POST /auth/verify-email
   */
  @Post('verify-email')
  @Bind(Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async verifyEmail(body, res) {
    const { email, otp } = body || {};
    if (!email || !otp) {
      throw new HttpException(
        'email and otp are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const result = await this.authService.verifyEmail(email, otp);
    if (result.access_token || result.refresh_token) {
      setAuthCookies(res, result.access_token, result.refresh_token);
    }
    return result;
  }

  /**
   * POST /auth/resend-verification-email
   */
  @Post('resend-verification-email')
  @Bind(Req(), Body())
  @HttpCode(HttpStatus.OK)
  async resendVerificationEmail(req, body) {
    const email = (body && body.email) || '';
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }
    await this.captchaService.verify(
      this.captchaService.extractToken(req, body),
      {
        remoteIp: getClientIp(req),
        expectedAction: 'resend_verification',
        idempotencyKey: req?.requestId,
      },
    );
    return this.authService.resendVerificationEmail(email);
  }

  // -------------------------------------------------------------------------
  // CSRF Token & CAPTCHA Public Configuration
  // -------------------------------------------------------------------------

  @Get('csrf')
  @Bind(Req(), Res({ passthrough: true }))
  getCsrfToken(req, res) {
    const existing = req?.cookies?.[CSRF_COOKIE_NAME];
    const token = existing || setCsrfCookie(res);
    return { csrfToken: token };
  }

  @Get('captcha/config')
  getCaptchaConfig() {
    return this.captchaService.getPublicConfig();
  }

  // -------------------------------------------------------------------------
  // Two-Factor Authentication (TOTP 2FA)
  // -------------------------------------------------------------------------

  @Get('2fa/status')
  @Bind(Req())
  async getTwoFactorStatus(req) {
    const { userId } = requireAuth(req);
    return this.twoFactorService.getStatus(userId);
  }

  @Post('2fa/setup')
  @Bind(Req())
  @HttpCode(HttpStatus.OK)
  async beginTwoFactorSetup(req) {
    const { userId } = requireAuth(req);
    return this.twoFactorService.beginSetup(userId);
  }

  @Post('2fa/verify-setup')
  @Bind(Req(), Body())
  @HttpCode(HttpStatus.OK)
  async verifyTwoFactorSetup(req, body) {
    const { userId } = requireAuth(req);
    return this.twoFactorService.verifyAndEnable(userId, body?.code);
  }

  @Post('2fa/verify')
  @Bind(Req(), Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async verifyTwoFactorTotp(req, body, res) {
    const mfaToken =
      body?.mfaToken ||
      body?.mfa_token ||
      req?.cookies?.[MFA_CHALLENGE_COOKIE_NAME];
    const code = body?.code;
    const meta = {
      ip: getClientIp(req),
      userAgent: req?.headers?.['user-agent'] || null,
    };
    const result = await this.authService.completeTwoFactorLogin(
      mfaToken,
      { code, requireMethod: 'totp' },
      meta,
    );
    clearMfaChallengeCookie(res);
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
  }

  @Post('2fa/recovery')
  @Bind(Req(), Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async verifyTwoFactorRecovery(req, body, res) {
    const mfaToken =
      body?.mfaToken ||
      body?.mfa_token ||
      req?.cookies?.[MFA_CHALLENGE_COOKIE_NAME];
    const recoveryCode =
      body?.recoveryCode || body?.recovery_code || body?.code;
    const meta = {
      ip: getClientIp(req),
      userAgent: req?.headers?.['user-agent'] || null,
    };
    const result = await this.authService.completeTwoFactorLogin(
      mfaToken,
      { recoveryCode, requireMethod: 'recovery' },
      meta,
    );
    clearMfaChallengeCookie(res);
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
  }

  @Post('2fa/verify-login')
  @Bind(Req(), Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async verifyTwoFactorLogin(req, body, res) {
    const mfaToken =
      body?.mfaToken ||
      body?.mfa_token ||
      req?.cookies?.[MFA_CHALLENGE_COOKIE_NAME];
    const code = body?.code;
    const recoveryCode = body?.recoveryCode || body?.recovery_code;
    const meta = {
      ip: getClientIp(req),
      userAgent: req?.headers?.['user-agent'] || null,
    };
    const result = await this.authService.completeTwoFactorLogin(
      mfaToken,
      { code, recoveryCode },
      meta,
    );
    clearMfaChallengeCookie(res);
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
  }

  @Post('2fa/regenerate-recovery')
  @Bind(Req(), Body())
  @HttpCode(HttpStatus.OK)
  async regenerateRecoveryCodesCanonical(req, body) {
    const { userId } = requireAuth(req);
    return this.twoFactorService.regenerateRecoveryCodes(userId, {
      password: body?.password,
      code: body?.code,
    });
  }

  @Post('2fa/recovery-codes/regenerate')
  @Bind(Req(), Body())
  @HttpCode(HttpStatus.OK)
  async regenerateRecoveryCodes(req, body) {
    return this.regenerateRecoveryCodesCanonical(req, body);
  }

  @Post('2fa/disable')
  @Bind(Req(), Body())
  @HttpCode(HttpStatus.OK)
  async disableTwoFactor(req, body) {
    const { userId } = requireAuth(req);
    return this.twoFactorService.disable(userId, {
      password: body?.password,
      code: body?.code,
      recoveryCode: body?.recoveryCode || body?.recovery_code,
    });
  }

  // -------------------------------------------------------------------------
  // OAuth 2.0 / OpenID Connect (Google & GitHub)
  // -------------------------------------------------------------------------

  @Get('oauth/providers')
  getOAuthProviders() {
    return { providers: this.oauthService.listEnabledProviders() };
  }

  @Get('oauth/accounts')
  @Bind(Req())
  async listOAuthAccounts(req) {
    const { userId } = requireAuth(req);
    const accounts = await this.oauthService.listLinkedAccounts(userId);
    return { accounts };
  }

  @Get('oauth/:provider/start')
  @Bind(Param('provider'), Req())
  async startOAuth(provider, req) {
    const remoteIp = getClientIp(req);
    await this.captchaService.enforceConditional(
      'oauth_start',
      `${provider}:${remoteIp}`,
      this.captchaService.extractToken(req),
      { remoteIp, expectedAction: 'oauth_start', threshold: 5, windowSec: 300 },
    );
    return this.oauthService.startAuth(provider);
  }

  @Post('oauth/:provider/link')
  @Bind(Req(), Param('provider'))
  @HttpCode(HttpStatus.OK)
  async startOAuthLink(req, provider) {
    const { userId } = requireAuth(req);
    return this.oauthService.startAuth(provider, { linkUserId: userId });
  }

  @Get('oauth/:provider/callback')
  @Bind(Param('provider'), Query(), Req(), Res())
  async handleOAuthCallback(provider, queryParams, req, res) {
    const frontendUrl = (
      process.env.FRONTEND_URL ||
      process.env.APP_BASE_URL ||
      'http://localhost:5173'
    ).replace(/\/$/, '');

    try {
      const outcome = await this.oauthService.handleCallback(provider, {
        code: queryParams?.code,
        state: queryParams?.state,
        error: queryParams?.error,
      });

      if (outcome.mode === 'linked') {
        return res.redirect(
          `${frontendUrl}/settings?oauth_linked=${encodeURIComponent(outcome.provider)}`,
        );
      }

      const meta = {
        ip: getClientIp(req),
        userAgent: req?.headers?.['user-agent'] || null,
      };
      const postOAuth = await this.authService.handlePostOAuthLogin(
        outcome.user,
        provider,
        meta,
      );

      if (postOAuth.requires_two_factor) {
        clearAuthCookies(res);
        setMfaChallengeCookie(res, postOAuth.mfa_token);
        return res.redirect(
          `${frontendUrl}/signin?mfa_required=1&provider=${encodeURIComponent(provider)}`,
        );
      }

      setAuthCookies(
        res,
        postOAuth.session.access_token,
        postOAuth.session.refresh_token,
      );
      return res.redirect(`${frontendUrl}/?oauth=success`);
    } catch (err) {
      if (!res || typeof res.redirect !== 'function') {
        throw err;
      }
      const msg = encodeURIComponent(err?.message || 'OAuth authentication failed');
      return res.redirect(`${frontendUrl}/signin?oauth_error=${msg}`);
    }
  }

  @Delete('oauth/:provider/unlink')
  @Bind(Req(), Param('provider'))
  async unlinkOAuth(req, provider) {
    const { userId } = requireAuth(req);
    return this.oauthService.unlinkAccount(userId, provider);
  }

  /**
   * GET /auth/google — Legacy alias delegating to PKCE+OIDC OAuthService
   */
  @Get('google')
  @Bind(Req())
  async googleAuth(req) {
    const remoteIp = getClientIp(req);
    await this.captchaService.enforceConditional(
      'oauth_start',
      `google:${remoteIp}`,
      this.captchaService.extractToken(req),
      { remoteIp, expectedAction: 'oauth_start', threshold: 5, windowSec: 300 },
    );
    const started = await this.oauthService.startAuth('google');
    return { url: started.authorizationUrl, state: started.state };
  }

  /**
   * GET /auth/google/callback — Legacy alias delegating to OAuthService
   */
  @Get('google/callback')
  @Bind(Query(), Req(), Res())
  async googleCallback(queryParams, req, res) {
    return this.handleOAuthCallback('google', queryParams, req, res);
  }

  /**
   * POST /auth/google — Explicitly reject untrusted direct client profile/token posts;
   * callers must use Authorization Code + PKCE flow via GET /auth/oauth/google/start.
   */
  @Post('google')
  async googlePost() {
    throw new HttpException(
      'Direct POST /auth/google is disabled. Use OAuth 2.0 Authorization Code + PKCE flow (/auth/oauth/google/start).',
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  /**
   * GET /auth/me
   */
  @Get('me')
  @Bind(Req())
  async me(req) {
    const userId = extractUserId(req);
    if (!userId) {
      throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
    }
    return this.authService.me(userId);
  }

  /**
   * GET /auth/profile
   */
  @Get('profile')
  @Bind(Req())
  async getProfile(req) {
    const userId = extractUserId(req);
    if (!userId) {
      throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
    }
    return this.authService.getProfile(userId);
  }

  /**
   * GET /auth/profile/:username
   */
  @Get('profile/:username')
  @Bind(Param('username'))
  async getProfileByUsername(username) {
    return this.authService.getProfileByUsername(username);
  }

  /**
   * PUT /auth/profile
   */
  @Put('profile')
  @Bind(Req(), Body())
  async updateProfile(req, body) {
    const { userId } = requireAuth(req);
    const { name, bio } = body || {};
    let avatar = body && body.avatar !== undefined ? body.avatar : undefined;
    if (req && req.files && Array.isArray(req.files)) {
      const avatarFile = req.files.find((f) => f.fieldname === 'avatar');
      if (avatarFile) {
        const { ext: fileExt } = validateImageUpload(avatarFile, 'avatar');
        if (avatarFile.buffer) {
          let previousAvatarUrl = null;
          try {
            const current = await this.authService.getProfile(userId);
            previousAvatarUrl = current?.avatar_url || null;
          } catch (_) {}

          try {
            const optimized =
              await this.imageOptimizationService.processAndUpload(
                avatarFile.buffer,
                {
                  category: 'user-avatar',
                  entityId: userId,
                },
              );
            avatar = optimized.primaryUrl;
            if (previousAvatarUrl && previousAvatarUrl !== avatar) {
              this.imageOptimizationService
                .deleteVariantsByUrl(previousAvatarUrl)
                .catch(() => {});
            }
          } catch (err) {
            if (err?.status === 400) throw err;
            console.warn('[RustFS] Avatar upload fallback:', err.message);
            avatar = `/avatars/${userId}${fileExt}`;
          }
        } else {
          avatar = `/avatars/${userId}${fileExt}`;
        }
      }
    }
    return this.authService.updateProfile(userId, { name, bio, avatar });
  }
}
