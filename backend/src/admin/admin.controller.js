import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AdminService } from './admin.service';

@Controller('admin')
@Dependencies(AdminService)
export class AdminController {
  constructor(adminService) {
    this.adminService = adminService;
  }

  @Post('auth/login')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async login(body) {
    return {
      access_token: 'admin-jwt-token-placeholder',
      user: {
        id: 'admin-1',
        username: (body && body.username) || 'admin',
        role: 'administrator',
      },
    };
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.OK)
  async logout() {
    return { message: 'Admin logged out' };
  }

  @Get('stats')
  async getStats() {
    return this.adminService.getStats();
  }

  @Get('analytics/overview')
  async getAnalyticsOverview() {
    return this.adminService.getStats();
  }

  @Get('users')
  async getUsers() {
    return this.adminService.getUsers();
  }

  @Get('artists')
  async getArtists() {
    return this.adminService.getArtists();
  }

  @Delete('users/:id')
  @Bind(Param('id'))
  async deleteUser(id) {
    return this.adminService.deleteUser(id);
  }

  @Put('users/:id')
  @Bind(Param('id'), Body())
  async updateUserRole(id, body) {
    return this.adminService.updateUserRole(id, body || {});
  }

  @Patch('users/:id/status')
  @Bind(Param('id'), Body())
  async updateUserStatus(id, body) {
    return this.adminService.updateUserRole(id, body || {});
  }

  @Patch('users/:id/role')
  @Bind(Param('id'), Body())
  async patchUserRole(id, body) {
    return this.adminService.updateUserRole(id, body || {});
  }

  @Delete('artists/:id')
  @Bind(Param('id'))
  async deleteArtist(id) {
    return this.adminService.deleteArtist(id);
  }

  @Delete('tracks/:id')
  @Bind(Param('id'))
  async deleteTrack(id) {
    return this.adminService.deleteTrack(id);
  }

  @Get('moderation/queue')
  async getModerationQueue() {
    return this.adminService.getModerationQueue();
  }

  @Post('moderation/action')
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async handleModerationAction(body) {
    return this.adminService.handleModerationAction(body || {});
  }

  @Get('catalog')
  async getCatalog() {
    return this.adminService.getCatalog();
  }
}
