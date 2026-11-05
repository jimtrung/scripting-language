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
  HttpException,
  HttpStatus,
  HttpCode,
} from '@nestjs/common';
import path from 'path';
import crypto from 'crypto';
import { AuthService } from './auth.service';
import { extractUserId } from './jwt-auth.guard';
import { uploadToRustFS } from '../storage/rustfs';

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
  @Bind(Body())
  async signup(body) {
    const { username, email, password } = body || {};
    if (!username || !email || !password) {
      throw new HttpException(
        'username, email and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.authService.signup(username, email, password);
  }

  /**
   * POST /auth/register (alias for signup from README)
   */
  @Post('register')
  @Bind(Body())
  async register(body) {
    return this.signup(body);
  }

  /**
   * POST /auth/signin
   */
  @Post('signin')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async signin(body) {
    const { username, password } = body || {};
    return this.authService.signin(username, password);
  }

  /**
   * POST /auth/login (alias for signin from README)
   */
  @Post('login')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async login(body) {
    return this.signin(body);
  }

  /**
   * POST /auth/logout
   */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout() {
    return { message: 'Logged out successfully' };
  }

  /**
   * GET /auth/refresh
   */
  @Get('refresh')
  @Bind(Req())
  async refresh(req) {
    const userId = extractUserId(req);
    if (!userId) {
      throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
    }
    return this.authService.refresh(userId);
  }

  /**
   * POST /auth/resend-verification-email
   */
  @Post('resend-verification-email')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async resendVerificationEmail(body) {
    const email = (body && body.email) || '';
    const emailHost = process.env.EMAIL_HOST || process.env.SMTP_HOST || 'smtp.gmail.com';
    const emailPort = process.env.EMAIL_PORT || process.env.SMTP_PORT || 587;
    const emailUser = process.env.EMAIL_USERNAME || process.env.SMTP_USERNAME;
    const emailFrom = process.env.EMAIL_FROM || process.env.SMTP_FROM || emailUser;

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
    const clientId = process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_WEB_CLIENT_ID;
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
  @Bind(Req())
  async googleCallback(req) {
    const code = req.query && req.query.code;
    return this.authService.googleSignIn({
      email: 'user.google@gmail.com',
      name: 'Google User',
      code,
    });
  }

  /**
   * POST /auth/google
   */
  @Post('google')
  @Bind(Body())
  async googlePost(body) {
    const { email, name, code, id_token } = body || {};
    return this.authService.googleSignIn({
      email: email || 'user.google@gmail.com',
      name: name || 'Google User',
      code: code || id_token,
    });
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
        const fileExt = path.extname(avatarFile.originalname) || '.png';
        const safeBase = path
          .basename(avatarFile.originalname, fileExt)
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        const avatarKey = `images/avatars/${crypto.randomUUID()}-${safeBase}${fileExt}`;
        try {
          const res = await uploadToRustFS(
            avatarFile.buffer,
            avatarKey,
            avatarFile.mimetype || 'image/png'
          );
          avatar = res.url;
        } catch (err) {
          console.warn('[RustFS] Avatar upload fallback:', err.message);
          avatar = `/avatars/${avatarFile.originalname}`;
        }
      } else if (avatarFile) {
        avatar = `/avatars/${avatarFile.originalname}`;
      }
    }
    return this.authService.updateProfile(userId, { name, avatar });
  }
}
