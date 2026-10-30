import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Put,
  Req,
  Body,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { extractUserId } from '../auth/jwt-auth.guard';

@Controller('users')
@Dependencies(AuthService)
export class UsersController {
  constructor(authService) {
    this.authService = authService;
  }

  @Get('profile')
  @Bind(Req())
  async getProfile(req) {
    const userId = extractUserId(req) || 'u-1';
    return this.authService.getProfile(userId);
  }

  @Put('profile')
  @Bind(Req(), Body())
  async updateProfile(req, body) {
    const userId = extractUserId(req) || 'u-1';
    const { name, avatar } = body || {};
    return this.authService.updateProfile(userId, { name, avatar });
  }
}
