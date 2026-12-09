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
  ForbiddenException,
} from '@nestjs/common';
import { PlaylistService } from './playlist.service';
import { extractUserId, requireAuth } from '../auth/jwt-auth.guard';
import { query, isUuid } from '../database/pool';

async function assertPlaylistOwnerOrAdmin(playlistId, actor) {
  if (actor.role === 'admin') return;
  if (!isUuid(playlistId)) return; // let service return 404
  const res = await query('SELECT owner_id FROM playlists WHERE id = $1', [
    playlistId,
  ]);
  if (!res.rows[0]) return; // let service return 404
  if (res.rows[0].owner_id !== actor.userId) {
    throw new ForbiddenException(
      'You do not have permission to modify this playlist',
    );
  }
}

@Controller('playlist')
@Dependencies(PlaylistService)
export class PlaylistController {
  constructor(playlistService) {
    this.playlistService = playlistService;
  }

  @Get('all')
  @Bind(Req())
  async findAll(req) {
    const userId = extractUserId(req);
    return this.playlistService.findAll(userId);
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
    const actor = requireAuth(req);
    return this.playlistService.create(actor.userId, body || {});
  }

  @Post('add')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async addTrackToPlaylist(body, req) {
    const actor = requireAuth(req);
    const playlistId = body?.playlist_id || body?.playlistId;
    const trackId = body?.track_id || body?.trackId;
    const position = body?.position;
    await assertPlaylistOwnerOrAdmin(playlistId, actor);
    return this.playlistService.addTrack(playlistId, trackId, position);
  }

  @Patch(':id')
  @Bind(Param('id'), Body(), Req())
  async update(id, body, req) {
    const actor = requireAuth(req);
    await assertPlaylistOwnerOrAdmin(id, actor);
    return this.playlistService.update(id, body || {});
  }

  @Delete(':id')
  @Bind(Param('id'), Req())
  async remove(id, req) {
    const actor = requireAuth(req);
    await assertPlaylistOwnerOrAdmin(id, actor);
    return this.playlistService.delete(id);
  }

  @Post(':id/tracks')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async addTrack(id, body, req) {
    const actor = requireAuth(req);
    await assertPlaylistOwnerOrAdmin(id, actor);
    const trackId = (body && (body.track_id || body.trackId)) || '';
    return this.playlistService.addTrack(id, trackId);
  }

  @Delete(':id/tracks/:trackId')
  @Bind(Param('id'), Param('trackId'), Req())
  async removeTrack(id, trackId, req) {
    const actor = requireAuth(req);
    await assertPlaylistOwnerOrAdmin(id, actor);
    return this.playlistService.removeTrack(id, trackId);
  }
}
