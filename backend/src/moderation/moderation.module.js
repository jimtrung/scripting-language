import { Global, Module } from '@nestjs/common';
import { RbacService, PermissionsGuard } from '../auth/rbac.service';
import { ModerationService } from './moderation.service';
import { AdminRbacService } from './admin-rbac.service';
import {
  RbacMeController,
  ModerationController,
  AdminRbacController,
} from './moderation.controller';
import { AdminModule } from '../admin/admin.module';

@Global()
@Module({
  imports: [AdminModule],
  controllers: [RbacMeController, ModerationController, AdminRbacController],
  providers: [RbacService, PermissionsGuard, ModerationService, AdminRbacService],
  exports: [RbacService, PermissionsGuard, ModerationService, AdminRbacService],
})
export class ModerationModule {}
