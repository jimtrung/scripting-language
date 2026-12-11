import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TwoFactorService } from './two-factor.service';
import { OAuthService } from './oauth.service';
import { SessionService } from './session.service';
import { CaptchaService } from '../security/captcha.service';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    TwoFactorService,
    OAuthService,
    SessionService,
    CaptchaService,
  ],
  exports: [
    AuthService,
    TwoFactorService,
    OAuthService,
    SessionService,
    CaptchaService,
  ],
})
export class AuthModule {}
