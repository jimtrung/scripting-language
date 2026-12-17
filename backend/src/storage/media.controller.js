import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Req,
  Body,
} from '@nestjs/common';
import { requireAuth, requireRole } from '../auth/jwt-auth.guard';
import { MediaCdnService } from './media-cdn.service';

@Controller('api')
@Dependencies(MediaCdnService)
export class MediaController {
  constructor(mediaCdnService) {
    this.mediaCdnService = mediaCdnService;
  }

  /**
   * GET /api/admin/media/metrics — Admin CDN & storage delivery metrics
   */
  @Get('admin/media/metrics')
  @Bind(Req())
  async getAdminMediaMetrics(req) {
    await requireRole(req, ['admin', 'moderator']);
    return this.mediaCdnService.getDeliveryMetrics();
  }

  /**
   * POST /api/admin/media/purge — Targeted CDN cache invalidation for specific media URLs/keys
   */
  @Post('admin/media/purge')
  @Bind(Req(), Body())
  async purgeMediaCache(req, body) {
    await requireRole(req, ['admin']);
    const urls = Array.isArray(body?.urls) ? body.urls : [];
    return this.mediaCdnService.purgeCdnUrls(urls);
  }

  /**
   * POST /api/media/delivery-error — Client telemetry for audio/image delivery errors
   */
  @Post('media/delivery-error')
  @Bind(Req(), Body())
  async reportDeliveryError(req, body) {
    requireAuth(req);
    const mediaType = body?.mediaType === 'image' ? 'image' : 'audio';
    this.mediaCdnService.recordDeliveryError(mediaType);
    return { recorded: true };
  }
}
