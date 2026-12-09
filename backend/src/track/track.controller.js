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
} from '@nestjs/common';
import path from 'path';
import crypto from 'crypto';
import { TrackService } from './track.service';
import { uploadToRustFS } from '../storage/rustfs';

@Controller('track')
@Dependencies(TrackService)
export class TrackController {
  constructor(trackService) {
    this.trackService = trackService;
  }

  /**
   * POST /track
   */
  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async create(body, req) {
    const data = { ...(body || {}) };
    const trackId = crypto.randomUUID();
    data.id = trackId;

    if (req && req.files && Array.isArray(req.files)) {
      const audioFile = req.files.find((f) => f.fieldname === 'audio');
      const coverFile = req.files.find((f) => f.fieldname === 'cover');

      if (audioFile && audioFile.buffer) {
        const fileExt = (
          path.extname(audioFile.originalname) || '.mp3'
        ).toLowerCase();
        const audioKey = `audio/tracks/${trackId}${fileExt}`;
        try {
          const res = await uploadToRustFS(
            audioFile.buffer,
            audioKey,
            audioFile.mimetype || 'audio/mpeg',
          );
          data.audio_url = res.url;
        } catch (err) {
          console.warn('[RustFS] Audio upload fallback:', err.message);
          if (!data.audio_url) {
            data.audio_url = `/audio/${trackId}${fileExt}`;
          }
        }
      } else if (audioFile && !data.audio_url) {
        const fileExt = (
          path.extname(audioFile.originalname) || '.mp3'
        ).toLowerCase();
        data.audio_url = `/audio/${trackId}${fileExt}`;
      }

      if (coverFile && coverFile.buffer) {
        const fileExt = (
          path.extname(coverFile.originalname) || '.jpg'
        ).toLowerCase();
        const coverKey = `images/covers/${trackId}${fileExt}`;
        try {
          const res = await uploadToRustFS(
            coverFile.buffer,
            coverKey,
            coverFile.mimetype || 'image/jpeg',
          );
          data.cover_url = res.url;
        } catch (err) {
          console.warn('[RustFS] Cover upload fallback:', err.message);
          if (!data.cover_url) {
            data.cover_url = `/covers/${trackId}${fileExt}`;
          }
        }
      } else if (coverFile && !data.cover_url) {
        const fileExt = (
          path.extname(coverFile.originalname) || '.jpg'
        ).toLowerCase();
        data.cover_url = `/covers/${trackId}${fileExt}`;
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
  @Bind(Param('id'), Body())
  async update(id, body) {
    return this.trackService.update(id, body || {});
  }

  /**
   * DELETE /track/:id
   */
  @Delete(':id')
  @Bind(Param('id'))
  async remove(id) {
    await this.trackService.delete(id);
    return { message: 'deleted' };
  }
}
