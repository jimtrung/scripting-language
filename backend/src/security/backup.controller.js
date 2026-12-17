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
import { getClientIp } from './security-logger';
import { AdminAuditLog } from '../database/models';
import { isUuid } from '../database/orm';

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
    await AdminAuditLog.create({
      actor_id: isUuid(actor.userId) ? actor.userId : null,
      actor_role: actor.role || 'admin',
      action: 'backup_created',
      target_type: 'backup',
      target_id: backup?.id ? String(backup.id) : null,
      details_json: { fileName: backup?.file_name || null },
      ip_address: getClientIp(req),
    }).catch(() => {});
    return { backup };
  }

  @Post(':id/verify')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async verifyBackup(id, req) {
    const actor = await requireRole(req, ['admin']);
    const result = await this.backupService.verifyBackup(id);
    await AdminAuditLog.create({
      actor_id: isUuid(actor.userId) ? actor.userId : null,
      actor_role: actor.role || 'admin',
      action: 'backup_verified',
      target_type: 'backup',
      target_id: id ? String(id) : null,
      details_json: { verified: Boolean(result?.verified ?? true) },
      ip_address: getClientIp(req),
    }).catch(() => {});
    return result;
  }
}
