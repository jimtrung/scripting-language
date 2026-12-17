import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import crypto from 'crypto';
import { TrackService } from './track.service';
import { PlaybackAnalyticsService } from './playback-analytics.service';
import { uploadToRustFS } from '../storage/rustfs';
import { ImageOptimizationService } from '../storage/image-optimization.service';
import { MediaCdnService, AUDIO_CACHE_CONTROL } from '../storage/media-cdn.service';
import { requireAuth, extractUserId } from '../auth/jwt-auth.guard';
import { isUuid } from '../database/orm';
import { Track, Artist } from '../database/models';
import {
  validateAudioUpload,
  validateImageUpload,
  isSafeMediaUrl,
} from '../security/file-validation';

async function assertTrackOwnerOrAdmin(trackId, actor) {
  if (actor.role === 'admin') return;
  if (!isUuid(trackId)) return; // let service return 404
  const track = await Track.findByPk(trackId, {
    attributes: ['id', 'artist_id'],
    include: [{ model: Artist, as: 'artist', attributes: ['user_id'] }],
  });
  if (!track) return; // let service return 404
  const ownerUserId = track.artist?.user_id || null;
  if (!ownerUserId || ownerUserId !== actor.userId) {
    throw new ForbiddenException('You do not have permission to modify this track');
  }
}

async function assertArtistOwnerOrAdmin(artistId, actor) {
  if (actor.role === 'admin') return;
  if (!isUuid(artistId)) return; // let service validate
  const artist = await Artist.findByPk(artistId, { attributes: ['user_id'] });
  if (!artist) return; // let service handle FK error
  const ownerUserId = artist.user_id;
  if (ownerUserId && ownerUserId !== actor.userId) {
    throw new ForbiddenException('You do not have permission to upload tracks for this artist');
  }
}

@Controller('track')
@Dependencies(TrackService, ImageOptimizationService, MediaCdnService)
export class TrackController {
  constructor(trackService, imageOptimizationService, mediaCdnService) {
    this.trackService = trackService;
    this.imageOptimizationService =
      imageOptimizationService || new ImageOptimizationService();
    this.mediaCdnService = mediaCdnService || new MediaCdnService();
  }

  /**
   * POST /track
   */
  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async create(body, req) {
    const actor = requireAuth(req);
    const data = { ...(body || {}) };
    await assertArtistOwnerOrAdmin(data.artist_id, actor);

    if (data.audio_url && !isSafeMediaUrl(data.audio_url)) {
      throw new BadRequestException('Invalid audio_url');
    }
    if (data.cover_url && !isSafeMediaUrl(data.cover_url)) {
      throw new BadRequestException('Invalid cover_url');
    }

    const trackId = crypto.randomUUID();
    data.id = trackId;

    if (req && req.files && Array.isArray(req.files)) {
      const audioFile = req.files.find((f) => f.fieldname === 'audio');
      const coverFile = req.files.find((f) => f.fieldname === 'cover');

      if (audioFile) {
        const { ext: fileExt, contentType } = validateAudioUpload(audioFile);
        if (audioFile.buffer) {
          const audioKey = `audio/tracks/${trackId}${fileExt}`;
          try {
            const res = await uploadToRustFS(
              audioFile.buffer,
              audioKey,
              contentType,
              undefined,
              { cacheControl: AUDIO_CACHE_CONTROL },
            );
            data.audio_url = this.mediaCdnService.toPublicMediaUrl(res.url);
            data.file_size_bytes = audioFile.buffer.length;
            this.mediaCdnService.recordUploadResult(true);
          } catch (err) {
            this.mediaCdnService.recordUploadResult(false);
            console.warn('[RustFS] Audio upload fallback:', err.message);
            if (!data.audio_url) {
              data.audio_url = `/audio/${trackId}${fileExt}`;
            }
          }
        } else if (!data.audio_url) {
          data.audio_url = `/audio/${trackId}${fileExt}`;
        }
      }

      if (coverFile) {
        const { ext: fileExt } = validateImageUpload(coverFile, 'cover');
        if (coverFile.buffer) {
          try {
            const optimized =
              await this.imageOptimizationService.processAndUpload(
                coverFile.buffer,
                {
                  category: 'track-cover',
                  entityId: trackId,
                },
              );
            data.cover_url = optimized.primaryUrl;
          } catch (err) {
            if (err?.status === 400) throw err;
            console.warn('[RustFS] Cover upload fallback:', err.message);
            if (!data.cover_url) {
              data.cover_url = `/covers/${trackId}${fileExt}`;
            }
          }
        } else if (!data.cover_url) {
          data.cover_url = `/covers/${trackId}${fileExt}`;
        }
      }
    }

    return this.trackService.create(data);
  }

  /**
   * GET /track
   */
  @Get()
  async findAll() {
    return this.trackService.findAll();
  }

  /**
   * GET /track/:id
   */
  @Get(':id')
  @Bind(Param('id'))
  async findById(id) {
    return this.trackService.findById(id);
  }

  /**
   * PUT /track/:id
   */
  @Put(':id')
  @Bind(Param('id'), Body(), Req())
  async update(id, body, req) {
    const actor = requireAuth(req);
    await assertTrackOwnerOrAdmin(id, actor);
    return this.trackService.update(id, body || {});
  }

  /**
   * POST /track/:id/playback-event
   * Records deduplicated playback telemetry (qualified stream, completion, skip, listening duration).
   * Supports both authenticated and anonymous playback sessions.
   */
  @Post(':id/playback-event')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async recordPlaybackEvent(id, body, req) {
    const userId = extractUserId(req);
    const analytics = this.playbackAnalyticsService || new PlaybackAnalyticsService();
    return analytics.recordPlaybackEvent({
      userId,
      trackId: id,
      playlistId: body?.playlist_id || body?.playlistId || null,
      sessionId: body?.session_id || body?.sessionId || null,
      playIndex: body?.play_index ?? body?.playIndex ?? 0,
      eventType: body?.event_type || body?.eventType || 'progress',
      listenDuration: body?.listen_duration ?? body?.listenDuration ?? 0,
      playbackPosition: body?.playback_position ?? body?.playbackPosition ?? 0,
      trackDuration: body?.track_duration ?? body?.trackDuration ?? 0,
      listenedAt: body?.listened_at || body?.listenedAt || body?.created_at || null,
    });
  }

  /**
   * DELETE /track/:id
   */
  @Delete(':id')
  @Bind(Param('id'), Req())
  async remove(id, req) {
    const actor = requireAuth(req);
    await assertTrackOwnerOrAdmin(id, actor);
    let existingCoverUrl = null;
    let existingAudioUrl = null;
    try {
      const existing = await this.trackService.findById(id);
      existingCoverUrl = existing?.cover_url || null;
      existingAudioUrl = existing?.audio_url || null;
    } catch (_) {}
    await this.trackService.delete(id);
    if (existingCoverUrl) {
      this.imageOptimizationService
        .deleteVariantsByUrl(existingCoverUrl)
        .then((deletedKeys) => {
          if (deletedKeys.length > 0) {
            this.mediaCdnService.purgeCdnUrls(deletedKeys).catch(() => {});
          }
        })
        .catch(() => {});
    }
    if (existingAudioUrl) {
      this.mediaCdnService.purgeCdnUrls([existingAudioUrl]).catch(() => {});
    }
    return { message: 'deleted' };
  }
}
