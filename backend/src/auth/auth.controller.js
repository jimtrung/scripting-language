import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Param,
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
import { extractUserId, requireAuth } from './jwt-auth.guard';
import { ImageOptimizationService } from '../storage/image-optimization.service';
import { validateImageUpload } from '../security/file-validation';

const ACCESS_TOKEN_MAX_AGE = 2 * 60 * 60 * 1000; // 2 hours
const REFRESH_TOKEN_MAX_AGE = 168 * 60 * 60 * 1000; // 168 hours (7 days)

function setAuthCookies(res, accessToken, refreshToken) {
  if (!res || typeof res.cookie !== 'function') return;
  const isProd = process.env.NODE_ENV === 'production';
  if (accessToken) {
    res.cookie('access_token', accessToken, {
      maxAge: ACCESS_TOKEN_MAX_AGE,
      httpOnly: false,
      secure: isProd,
      sameSite: 'lax',
      path: '/',
    });
  }
  if (refreshToken) {
    res.cookie('refresh_token', refreshToken, {
      maxAge: REFRESH_TOKEN_MAX_AGE,
      httpOnly: false,
      secure: isProd,
      sameSite: 'lax',
      path: '/',
    });
  }
}

function clearAuthCookies(res) {
  if (!res || typeof res.clearCookie !== 'function') return;
  res.clearCookie('access_token', { path: '/' });
  res.clearCookie('refresh_token', { path: '/' });
}

@Controller('auth')
@Dependencies(AuthService, ImageOptimizationService)
export class AuthController {
  constructor(authService, imageOptimizationService) {
    this.authService = authService;
    this.imageOptimizationService =
      imageOptimizationService || new ImageOptimizationService();
  }

  /**
   * POST /auth/signup
   */
  @Post('signup')
  @Bind(Body(), Res({ passthrough: true }))
  async signup(body, res) {
    const { username, email, password } = body || {};
    if (!username || !email || !password) {
      throw new HttpException(
        'username, email and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const result = await this.authService.signup(username, email, password);
    if (result.access_token || result.refresh_token) {
      setAuthCookies(res, result.access_token, result.refresh_token);
    }
    return result;
  }

  /**
   * POST /auth/register (alias for signup from README)
   */
  @Post('register')
  @Bind(Body(), Res({ passthrough: true }))
  async register(body, res) {
    return this.signup(body, res);
  }

  /**
   * POST /auth/signin
   */
  @Post('signin')
  @Bind(Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async signin(body, res) {
    const { username, password } = body || {};
    const result = await this.authService.signin(username, password);
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
  }

  /**
   * POST /auth/login (alias for signin from README)
   */
  @Post('login')
  @Bind(Body(), Res({ passthrough: true }))
  @HttpCode(HttpStatus.OK)
  async login(body, res) {
    return this.signin(body, res);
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

    const result = await this.authService.refresh(refreshToken);
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
  }

  /**
   * POST /auth/forgot-password
   */
  @Post('forgot-password')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async forgotPassword(body) {
    const email = body?.email;
    if (!email) {
      throw new HttpException('Email is required', HttpStatus.BAD_REQUEST);
    }
    return this.authService.forgotPassword(email);
  }

  /**
   * POST /auth/reset-password
   */
  @Post('reset-password')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async resetPassword(body) {
    const { token, password } = body || {};
    if (!token || !password) {
      throw new HttpException(
        'token and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }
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
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async resendVerificationEmail(body) {
    const email = (body && body.email) || '';
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      throw new HttpException('A valid email is required', HttpStatus.BAD_REQUEST);
    }
    return this.authService.resendVerificationEmail(email);
  }

  /**
   * GET /auth/google
   * Generate Google OAuth authorization URL
   */
  @Get('google')
  @Bind(Req())
  async googleAuth(req) {
    const clientId =
      process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_WEB_CLIENT_ID;
    const redirectUri =
      process.env.GOOGLE_REDIRECT_URL ||
      `${process.env.APP_BASE_URL || 'http://localhost:3000'}/auth/google/callback`;
    const scope = encodeURIComponent('openid email profile');
    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${encodeURIComponent(
      redirectUri,
    )}&response_type=code&scope=${scope}&access_type=offline&prompt=consent`;

    return {
      url: authUrl,
      client_id: clientId,
      redirect_uri: redirectUri,
    };
  }

  /**
   * GET /auth/google/callback
   * Disabled until server-side Google OAuth code/ID-token verification is implemented.
   */
  @Get('google/callback')
  async googleCallback() {
    throw new HttpException(
      'Google OAuth callback verification is not implemented',
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  /**
   * POST /auth/google
   * Disabled until server-side Google ID-token cryptographic verification is implemented.
   */
  @Post('google')
  async googlePost() {
    throw new HttpException(
      'Google OAuth token verification is not implemented',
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
    const { name } = body || {};
    let avatar = (body && body.avatar) || null;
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
    return this.authService.updateProfile(userId, { name, avatar });
  }
}
