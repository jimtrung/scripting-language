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
import { AuthService } from './auth.service';
import { extractUserId } from './jwt-auth.guard';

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
    return { message: 'ok' };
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
      if (avatarFile) {
        avatar = `/avatars/${avatarFile.originalname}`;
      }
    }
    return this.authService.updateProfile(userId, { name, avatar });
  }
}
