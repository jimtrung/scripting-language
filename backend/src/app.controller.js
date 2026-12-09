import { Controller, Dependencies, Get } from '@nestjs/common';
import { AppService } from './app.service';
import { isRustFSAvailable } from './storage/rustfs';
import { isRedisAvailable } from './auth/otp-store';

@Controller()
@Dependencies(AppService)
export class AppController {
  constructor(appService) {
    this.appService = appService;
  }

  @Get()
  getHello() {
    return this.appService.getHello();
  }

  @Get('health')
  async getHealth() {
    const [rustfsAlive, redisAlive] = await Promise.all([
      isRustFSAvailable(),
      isRedisAvailable(),
    ]);
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      services: {
        rustfs: rustfsAlive ? 'connected' : 'disconnected',
        redis: redisAlive ? 'connected' : 'disconnected',
      },
    };
  }
}
