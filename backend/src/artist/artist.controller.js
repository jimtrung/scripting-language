import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  HttpException,
} from '@nestjs/common';
import { ArtistService } from './artist.service';
import { extractUserId, requireAuth } from '../auth/jwt-auth.guard';

@Controller('artist')
@Dependencies(ArtistService)
export class ArtistController {
  constructor(artistService) {
    this.artistService = artistService;
  }

  // ----------------------------------------------------
  // Auth & Profile
  // ----------------------------------------------------
  @Post('auth/login')
  @HttpCode(HttpStatus.NOT_IMPLEMENTED)
  async login() {
    throw new HttpException(
      'Use /auth/signin to authenticate',
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  @Post('auth/logout')
  @Bind(Req())
  @HttpCode(HttpStatus.OK)
  async logout(req) {
    requireAuth(req);
    return { message: 'Artist logged out' };
  }

  @Get('profile')
  @Bind(Req())
  async getProfile(req) {
    const { userId } = requireAuth(req);
    return {
      id: userId,
      name: 'Artist Display Name',
      bio: 'Music creator bio and information',
      banner_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4',
      avatar_url: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f',
      role: 'artist',
    };
  }

  @Put('profile')
  @Bind(Body(), Req())
  async updateProfile(body, req) {
    requireAuth(req);
    return {
      message: 'Profile updated successfully',
      ...(body || {}),
      updated_at: new Date().toISOString(),
    };
  }

  // ----------------------------------------------------
  // Tracks Management (Artist) — declared before :id to avoid route shadowing
  // ----------------------------------------------------
  @Post('tracks/upload')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async uploadTrack(body, req) {
    const { userId } = requireAuth(req);
    return this.artistService.uploadTrack(userId, body || {});
  }

  @Get('tracks')
  @Bind(Req())
  async getArtistTracks(req) {
    const { userId } = requireAuth(req);
    return this.artistService.getArtistTracks(userId);
  }

  @Patch('tracks/:id')
  @Bind(Param('id'), Body(), Req())
  async updateTrack(id, body, req) {
    requireAuth(req);
    return this.artistService.updateTrack(id, body || {});
  }

  @Delete('tracks/:id')
  @Bind(Param('id'), Req())
  async deleteTrack(id, req) {
    requireAuth(req);
    return this.artistService.deleteTrack(id);
  }

  // ----------------------------------------------------
  // Albums Management (Artist)
  // ----------------------------------------------------
  @Post('albums')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createAlbum(body, req) {
    const { userId } = requireAuth(req);
    return this.artistService.createAlbum(userId, body || {});
  }

  @Patch('albums/:id')
  @Bind(Param('id'), Body(), Req())
  async updateAlbum(id, body, req) {
    requireAuth(req);
    return this.artistService.updateAlbum(id, body || {});
  }

  @Delete('albums/:id')
  @Bind(Param('id'), Req())
  async deleteAlbum(id, req) {
    requireAuth(req);
    return this.artistService.deleteAlbum(id);
  }

  @Post('albums/:id/tracks')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async addTrackToAlbum(id, body, req) {
    requireAuth(req);
    return this.artistService.addTrackToAlbum(id, body || {});
  }

  @Delete('albums/:id/tracks/:trackId')
  @Bind(Param('id'), Param('trackId'), Req())
  async removeTrackFromAlbum(id, trackId, req) {
    requireAuth(req);
    return this.artistService.removeTrackFromAlbum(id, trackId);
  }

  // ----------------------------------------------------
  // Artist Directory & Follow
  // ----------------------------------------------------
  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createArtist(body, req) {
    const { userId } = requireAuth(req);
    const name = (body && body.name) || 'Artist';
    return this.artistService.createArtist(name, userId);
  }

  @Get()
  @Bind(Query('page'), Query('pageSize'))
  async findAll(page, pageSize) {
    const p = parseInt(page, 10) || 1;
    const ps = parseInt(pageSize, 10) || 20;
    return this.artistService.findAll(p, ps);
  }

  @Get(':id')
  @Bind(Param('id'))
  async findById(id) {
    return this.artistService.findById(id);
  }

  @Post(':id/follow')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.CREATED)
  async follow(id, req) {
    const { userId } = requireAuth(req);
    return this.artistService.follow(userId, id);
  }

  @Delete(':id/follow')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async unfollow(id, req) {
    const { userId } = requireAuth(req);
    return this.artistService.unfollow(userId, id);
  }

  @Get(':id/follow/status')
  @Bind(Param('id'), Req())
  async checkFollowStatus(id, req) {
    const userId = extractUserId(req);
    if (!userId) {
      return { is_following: false };
    }
    return this.artistService.checkFollowStatus(userId, id);
  }
}
