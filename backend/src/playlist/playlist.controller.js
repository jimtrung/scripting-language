import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { PlaylistService } from './playlist.service';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

function extractUserId(request) {
  const authHeader = request?.headers?.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  try {
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.sub;
  } catch {
    return null;
  }
}

@Controller('playlist')
@Dependencies(PlaylistService)
export class PlaylistController {
  constructor(playlistService) {
    this.playlistService = playlistService;
  }

  @Get('all')
  async findAll() {
    return this.playlistService.findAll();
  }

  @Get(':id')
  @Bind(Param('id'))
  async findById(id) {
    return this.playlistService.findById(id);
  }

  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async create(body, req) {
    const userId = extractUserId(req);
    return this.playlistService.create(userId, body || {});
  }

  @Post('add')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async addTrackToPlaylist(body, req) {
    const playlistId = body?.playlist_id || body?.playlistId;
    const trackId = body?.track_id || body?.trackId;
    const position = body?.position;
    return this.playlistService.addTrack(playlistId, trackId, position);
  }

  @Patch(':id')
  @Bind(Param('id'), Body())
  async update(id, body) {
    return this.playlistService.update(id, body || {});
  }

  @Delete(':id')
  @Bind(Param('id'))
  async remove(id) {
    return this.playlistService.delete(id);
  }

  @Post(':id/tracks')
  @Bind(Param('id'), Body())
  @HttpCode(HttpStatus.CREATED)
  async addTrack(id, body) {
    const trackId = (body && (body.track_id || body.trackId)) || '';
    return this.playlistService.addTrack(id, trackId);
  }

  @Delete(':id/tracks/:trackId')
  @Bind(Param('id'), Param('trackId'))
  async removeTrack(id, trackId) {
    return this.playlistService.removeTrack(id, trackId);
  }
}
