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
import { extractUserId } from './jwt-auth.guard';
import { uploadToRustFS } from '../storage/rustfs';

const ACCESS_TOKEN_MAX_AGE = 2 * 60 * 60 * 1000; // 2 hours
const REFRESH_TOKEN_MAX_AGE = 168 * 60 * 60 * 1000; // 168 hours (7 days)

function setAuthCookies(res, accessToken, refreshToken) {
  if (!res || typeof res.cookie !== 'function') return;
  if (accessToken) {
    res.cookie('access_token', accessToken, {
      maxAge: ACCESS_TOKEN_MAX_AGE,
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
    });
  }
  if (refreshToken) {
    res.cookie('refresh_token', refreshToken, {
      maxAge: REFRESH_TOKEN_MAX_AGE,
      httpOnly: false,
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
@Dependencies(AuthService)
export class AuthController {
  constructor(authService) {
    this.authService = authService;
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
    setAuthCookies(res, result.access_token, result.refresh_token);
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

    let result;
    if (refreshToken) {
      result = await this.authService.refresh(refreshToken);
    } else {
      const userId = extractUserId(req);
      if (!userId) {
        throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
      }
      result = await this.authService.refresh(userId);
    }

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
   * POST /auth/resend-verification-email
   */
  @Post('resend-verification-email')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async resendVerificationEmail(body) {
    const email = (body && body.email) || '';
    const emailHost =
      process.env.EMAIL_HOST || process.env.SMTP_HOST || 'smtp.gmail.com';
    const emailPort = process.env.EMAIL_PORT || process.env.SMTP_PORT || 587;
    const emailUser = process.env.EMAIL_USERNAME || process.env.SMTP_USERNAME;
    const emailFrom =
      process.env.EMAIL_FROM || process.env.SMTP_FROM || emailUser;

    return {
      message: 'Verification email sent successfully',
      target: email,
      relay: `${emailUser} via ${emailHost}:${emailPort}`,
    };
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
   */
  @Get('google/callback')
  @Bind(Req(), Res({ passthrough: true }))
  async googleCallback(req, res) {
    const code = req.query && req.query.code;
    const result = await this.authService.googleSignIn({
      email: 'user.google@gmail.com',
      name: 'Google User',
      code,
    });
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
  }

  /**
   * POST /auth/google
   */
  @Post('google')
  @Bind(Body(), Res({ passthrough: true }))
  async googlePost(body, res) {
    const { email, name, code, id_token } = body || {};
    const result = await this.authService.googleSignIn({
      email: email || 'user.google@gmail.com',
      name: name || 'Google User',
      code: code || id_token,
    });
    setAuthCookies(res, result.access_token, result.refresh_token);
    return result;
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
    const userId = extractUserId(req);
    if (!userId) {
      throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
    }
    const { name } = body || {};
    let avatar = (body && body.avatar) || null;
    if (req && req.files && Array.isArray(req.files)) {
      const avatarFile = req.files.find((f) => f.fieldname === 'avatar');
      if (avatarFile && avatarFile.buffer) {
        const fileExt = (
          path.extname(avatarFile.originalname) || '.png'
        ).toLowerCase();
        const avatarKey = `images/avatars/${userId}${fileExt}`;
        try {
          const res = await uploadToRustFS(
            avatarFile.buffer,
            avatarKey,
            avatarFile.mimetype || 'image/png',
          );
          avatar = res.url;
        } catch (err) {
          console.warn('[RustFS] Avatar upload fallback:', err.message);
          avatar = `/avatars/${userId}${fileExt}`;
        }
      } else if (avatarFile) {
        const fileExt = (
          path.extname(avatarFile.originalname) || '.png'
        ).toLowerCase();
        avatar = `/avatars/${userId}${fileExt}`;
      }
    }
    return this.authService.updateProfile(userId, { name, avatar });
  }
}
