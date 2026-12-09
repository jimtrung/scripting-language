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
import { uploadToRustFS } from '../storage/rustfs';
import { ImageOptimizationService } from '../storage/image-optimization.service';
import { requireAuth } from '../auth/jwt-auth.guard';
import { query, isUuid } from '../database/pool';
import {
  validateAudioUpload,
  validateImageUpload,
  isSafeMediaUrl,
} from '../security/file-validation';

async function assertTrackOwnerOrAdmin(trackId, actor) {
  if (actor.role === 'admin') return;
  if (!isUuid(trackId)) return; // let service return 404
  const res = await query(
    `SELECT a.user_id
     FROM tracks t
     LEFT JOIN artists a ON a.id = t.artist_id
     WHERE t.id = $1`,
    [trackId],
  );
  if (!res.rows[0]) return; // let service return 404
  const ownerUserId = res.rows[0].user_id;
  if (!ownerUserId || ownerUserId !== actor.userId) {
    throw new ForbiddenException('You do not have permission to modify this track');
  }
}

async function assertArtistOwnerOrAdmin(artistId, actor) {
  if (actor.role === 'admin') return;
  if (!isUuid(artistId)) return; // let service validate
  const res = await query('SELECT user_id FROM artists WHERE id = $1', [artistId]);
  if (!res.rows[0]) return; // let service handle FK error
  const ownerUserId = res.rows[0].user_id;
  if (ownerUserId && ownerUserId !== actor.userId) {
    throw new ForbiddenException('You do not have permission to upload tracks for this artist');
  }
}

@Controller('track')
@Dependencies(TrackService, ImageOptimizationService)
export class TrackController {
  constructor(trackService, imageOptimizationService) {
    this.trackService = trackService;
    this.imageOptimizationService =
      imageOptimizationService || new ImageOptimizationService();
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
            );
            data.audio_url = res.url;
          } catch (err) {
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
   * DELETE /track/:id
   */
  @Delete(':id')
  @Bind(Param('id'), Req())
  async remove(id, req) {
    const actor = requireAuth(req);
    await assertTrackOwnerOrAdmin(id, actor);
    let existingCoverUrl = null;
    try {
      const existing = await this.trackService.findById(id);
      existingCoverUrl = existing?.cover_url || null;
    } catch (_) {}
    await this.trackService.delete(id);
    if (existingCoverUrl) {
      this.imageOptimizationService
        .deleteVariantsByUrl(existingCoverUrl)
        .catch(() => {});
    }
    return { message: 'deleted' };
  }
}
