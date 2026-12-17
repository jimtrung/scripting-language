import {
  Controller,
  Dependencies,
  Bind,
  Post,
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { PlaybackAnalyticsService } from './playback-analytics.service';
import { extractUserId } from '../auth/jwt-auth.guard';

/**
 * Canonical REST endpoint for playback event tracking:
 * POST /api/tracks/:trackId/play-events
 * Supports both authenticated listeners and anonymous sessions.
 */
@Controller('api/tracks')
@Dependencies(PlaybackAnalyticsService)
export class PlayEventsController {
  constructor(playbackAnalyticsService) {
    this.playbackAnalyticsService =
      playbackAnalyticsService || new PlaybackAnalyticsService();
  }

  @Post(':trackId/play-events')
  @Bind(Param('trackId'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async recordPlayEvent(trackId, body, req) {
    const userId = extractUserId(req);
    const idempotencyKey =
      body?.idempotency_key ||
      body?.idempotencyKey ||
      req?.headers?.['idempotency-key'] ||
      null;

    return this.playbackAnalyticsService.recordPlaybackEvent({
      userId,
      trackId,
      playlistId: body?.playlist_id || body?.playlistId || null,
      sessionId: body?.session_id || body?.sessionId || null,
      playIndex: body?.play_index ?? body?.playIndex ?? 0,
      idempotencyKey,
      eventType: body?.event_type || body?.eventType || 'PLAY_PROGRESS',
      listenDuration:
        body?.listening_duration ??
        body?.listeningDuration ??
        body?.listen_duration ??
        body?.listenDuration ??
        0,
      playbackPosition: body?.playback_position ?? body?.playbackPosition ?? 0,
      trackDuration: body?.track_duration ?? body?.trackDuration ?? 0,
      listenedAt:
        body?.occurred_at ||
        body?.occurredAt ||
        body?.listened_at ||
        body?.listenedAt ||
        null,
    });
  }
}
