import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import { ArtistAnalyticsService } from './artist-analytics.service';
import { requireRole } from '../auth/jwt-auth.guard';

@Controller('api/artist/analytics')
@Dependencies(ArtistAnalyticsService)
export class ArtistAnalyticsController {
  constructor(artistAnalyticsService) {
    this.artistAnalyticsService =
      artistAnalyticsService || new ArtistAnalyticsService();
  }

  @Get('overview')
  @Bind(Query(), Req())
  async getOverview(query, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistAnalyticsService.getOverview(actor, query || {});
  }

  @Get('tracks')
  @Bind(Query(), Req())
  async getTracks(query, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistAnalyticsService.getTracksPerformance(actor, query || {});
  }

  @Get('tracks/:trackId')
  @Bind(Param('trackId'), Query(), Req())
  async getTrackDetail(trackId, query, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistAnalyticsService.getTrackAnalytics(actor, trackId, query || {});
  }

  @Get('tracks/:trackId/timeline')
  @Bind(Param('trackId'), Query(), Req())
  async getTrackTimeline(trackId, query, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistAnalyticsService.getTrackTimeline(actor, trackId, query || {});
  }

  @Get('engagement')
  @Bind(Query(), Req())
  async getEngagement(query, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistAnalyticsService.getEngagement(actor, query || {});
  }
}
