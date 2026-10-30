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
import { TrackService } from './track.service';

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
    if (req && req.files && Array.isArray(req.files)) {
      const audioFile = req.files.find((f) => f.fieldname === 'audio');
      const coverFile = req.files.find((f) => f.fieldname === 'cover');
      if (audioFile && !data.audio_url) {
        data.audio_url = `/audio/${audioFile.originalname}`;
      }
      if (coverFile && !data.cover_url) {
        data.cover_url = `/covers/${coverFile.originalname}`;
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
