import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Param,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { BackupService } from './backup.service';
import { requireRole } from '../auth/jwt-auth.guard';

@Controller(['api/admin/backups', 'admin/backups'])
@Dependencies(BackupService)
export class BackupController {
  constructor(backupService) {
    this.backupService = backupService;
  }

  @Get()
  @Bind(Req())
  async listBackups(req) {
    await requireRole(req, ['admin']);
    const backups = await this.backupService.listBackups();
    return {
      backups,
      retentionPolicy: this.backupService.getRetentionPolicy(),
    };
  }

  @Post()
  @Bind(Req())
  @HttpCode(HttpStatus.CREATED)
  async createBackup(req) {
    const actor = await requireRole(req, ['admin']);
    const backup = await this.backupService.createBackup({ triggeredBy: actor.userId });
    return { backup };
  }

  @Post(':id/verify')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async verifyBackup(id, req) {
    await requireRole(req, ['admin']);
    return this.backupService.verifyBackup(id);
  }
}
