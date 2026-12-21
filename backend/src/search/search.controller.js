import { Controller, Dependencies, Bind, Get, Query, Req } from '@nestjs/common';
import { SearchService } from './search.service';
import { CaptchaService } from '../security/captcha.service';
import { getClientIp } from '../security/security-logger';
import { extractUserId } from '../auth/jwt-auth.guard';

@Controller('search')
@Dependencies(SearchService, CaptchaService)
export class SearchController {
  constructor(searchService, captchaService) {
    this.searchService = searchService;
    this.captchaService = captchaService || new CaptchaService();
  }

  @Get()
  @Bind(Query('q'), Query('query'), Req())
  async search(query, queryAlt, req) {
    const remoteIp = getClientIp(req);
    const userId = extractUserId(req);
    await this.captchaService.enforceConditional(
      'search',
      userId ? `user:${userId}` : `ip:${remoteIp}`,
      this.captchaService.extractToken(req),
      { remoteIp, expectedAction: 'search', threshold: 25, windowSec: 60 },
    );
    return this.searchService.search(query || queryAlt || '');
  }
}
