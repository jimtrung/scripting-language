import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FamilyService } from './family.service';
import { requireAuth } from '../auth/jwt-auth.guard';

@Controller('api/families')
@Dependencies(FamilyService)
export class FamilyController {
  constructor(familyService) {
    this.familyService = familyService;
  }

  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createFamily(body, req) {
    const { userId } = requireAuth(req);
    return this.familyService.createFamily(userId, body?.name);
  }

  @Get('me')
  @Bind(Req())
  async getMyFamily(req) {
    const { userId } = requireAuth(req);
    return this.familyService.getMyFamily(userId);
  }

  @Post('invitations')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async inviteMember(body, req) {
    const { userId } = requireAuth(req);
    return this.familyService.inviteMember(userId, body?.email || body?.inviteeEmail);
  }

  @Post('invitations/accept')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(body, req) {
    const { userId } = requireAuth(req);
    return this.familyService.acceptInvitation(userId, body?.token);
  }

  @Delete('members/:id')
  @Bind(Param('id'), Req())
  async removeMember(id, req) {
    const { userId } = requireAuth(req);
    return this.familyService.removeMember(userId, id);
  }

  @Post('leave')
  @Bind(Req())
  @HttpCode(HttpStatus.OK)
  async leaveFamily(req) {
    const { userId } = requireAuth(req);
    return this.familyService.leaveFamily(userId);
  }
}
