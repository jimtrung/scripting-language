import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Param,
  Query,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { StudentVerificationService } from './student-verification.service';
import { requireAuth, requireRole } from '../auth/jwt-auth.guard';

@Controller('api')
@Dependencies(StudentVerificationService)
export class StudentVerificationController {
  constructor(studentVerificationService) {
    this.studentVerificationService = studentVerificationService;
  }

  @Post('student-verifications')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async submit(body, req) {
    const { userId } = requireAuth(req);
    const files = Array.isArray(req?.files) ? req.files : [];
    const documentFile =
      files.find((f) => f.fieldname === 'document') || files[0] || null;
    return this.studentVerificationService.submitApplication(userId, {
      schoolName: body?.schoolName || body?.school_name,
      studentIdNumber: body?.studentIdNumber || body?.student_id_number,
      studentEmail: body?.studentEmail || body?.student_email,
      documentFile,
    });
  }

  @Get('student-verifications/me')
  @Bind(Req())
  async getMine(req) {
    const { userId } = requireAuth(req);
    return this.studentVerificationService.getMyVerification(userId);
  }

  @Get('admin/student-verifications')
  @Bind(Query('status'), Req())
  async adminList(status, req) {
    await requireRole(req, ['admin']);
    return this.studentVerificationService.listApplications(status || '');
  }

  @Post('admin/student-verifications/:id/approve')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async adminApprove(id, req) {
    const actor = await requireRole(req, ['admin']);
    return this.studentVerificationService.approve(id, actor);
  }

  @Post('admin/student-verifications/:id/reject')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async adminReject(id, body, req) {
    const actor = await requireRole(req, ['admin']);
    return this.studentVerificationService.reject(id, actor, body?.reason);
  }
}
