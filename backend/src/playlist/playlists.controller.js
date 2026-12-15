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
import { isUuid } from '../database/orm';
import { Playlist } from '../database/models';

async function assertPlaylistOwner(playlistId, req) {
  const actor = requireAuth(req);
  if (!isUuid(playlistId)) return actor; // let service return 404
  const playlist = await Playlist.findByPk(playlistId, {
    attributes: ['owner_id'],
  });
  if (!playlist) return actor; // let service return 404
  if (playlist.owner_id !== actor.userId) {
    throw new ForbiddenException(
      'Only the owner of this playlist can edit it',
    );
  }
  return actor;
}

@Controller('playlists')
@Dependencies(PlaylistService)
export class PlaylistsController {
  constructor(playlistService) {
    this.playlistService = playlistService;
  }

  @Get()
  @Bind(Req())
  async findAll(req) {
    const userId = extractUserId(req);
    return this.playlistService.findAll(userId);
  }

  @Get(':id')
  @Bind(Param('id'), Req())
  async findById(id, req) {
    const userId = extractUserId(req);
    return this.playlistService.findById(id, userId);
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
    const playlistId = body?.playlist_id || body?.playlistId;
    const trackId = body?.track_id || body?.trackId;
    const position = body?.position;
    await assertPlaylistOwner(playlistId, req);
    return this.playlistService.addTrack(playlistId, trackId, position);
  }

  @Patch(':id')
  @Bind(Param('id'), Body(), Req())
  async update(id, body, req) {
    await assertPlaylistOwner(id, req);
    return this.playlistService.update(id, body || {});
  }

  @Delete(':id')
  @Bind(Param('id'), Req())
  async remove(id, req) {
    await assertPlaylistOwner(id, req);
    return this.playlistService.delete(id);
  }

  @Post(':id/tracks')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async addTrack(id, body, req) {
    await assertPlaylistOwner(id, req);
    const trackId = (body && (body.track_id || body.trackId)) || '';
    return this.playlistService.addTrack(id, trackId);
  }

  @Delete(':id/tracks/:trackId')
  @Bind(Param('id'), Param('trackId'), Req())
  async removeTrack(id, trackId, req) {
    await assertPlaylistOwner(id, req);
    return this.playlistService.removeTrack(id, trackId);
  }
}
