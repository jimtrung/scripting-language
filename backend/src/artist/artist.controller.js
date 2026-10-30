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
  UnauthorizedException,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { ArtistService } from './artist.service';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

function extractUserId(request) {
  const authHeader = request?.headers?.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedException('Missing or invalid authorization header');
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.sub;
  } catch {
    throw new UnauthorizedException('Invalid or expired token');
  }
}

function tryExtractUserId(request) {
  try {
    return extractUserId(request);
  } catch {
    return null;
  }
}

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
  @Bind(Body())
  @HttpCode(HttpStatus.OK)
  async login(body) {
    return {
      access_token: 'artist-jwt-token-placeholder',
      user: {
        id: 'artist-1',
        username: (body && body.username) || 'artist_user',
        role: 'artist',
      },
    };
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.OK)
  async logout() {
    return { message: 'Artist logged out' };
  }

  @Get('profile')
  @Bind(Req())
  async getProfile(req) {
    const userId = tryExtractUserId(req) || 'artist-1';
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
    return {
      message: 'Profile updated successfully',
      ...(body || {}),
      updated_at: new Date().toISOString(),
    };
  }

  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createArtist(body, req) {
    const userId = tryExtractUserId(req);
    const name = (body && body.name) || 'Artist';
    return this.artistService.createArtist(name, userId);
  }

  // ----------------------------------------------------
  // Artist Directory & Follow
  // ----------------------------------------------------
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
    const userId = tryExtractUserId(req) || 'u-1';
    return this.artistService.follow(userId, id);
  }

  @Delete(':id/follow')
  @Bind(Param('id'), Req())
  @HttpCode(HttpStatus.OK)
  async unfollow(id, req) {
    const userId = tryExtractUserId(req) || 'u-1';
    return this.artistService.unfollow(userId, id);
  }

  @Get(':id/follow/status')
  @Bind(Param('id'), Req())
  async checkFollowStatus(id, req) {
    const userId = tryExtractUserId(req) || 'u-1';
    return this.artistService.checkFollowStatus(userId, id);
  }

  // ----------------------------------------------------
  // Tracks Management (Artist)
  // ----------------------------------------------------
  @Post('tracks/upload')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async uploadTrack(body, req) {
    const userId = tryExtractUserId(req) || 'artist-1';
    return this.artistService.uploadTrack(userId, body || {});
  }

  @Get('tracks')
  @Bind(Req())
  async getArtistTracks(req) {
    const userId = tryExtractUserId(req) || 'artist-1';
    return this.artistService.getArtistTracks(userId);
  }

  @Patch('tracks/:id')
  @Bind(Param('id'), Body())
  async updateTrack(id, body) {
    return this.artistService.updateTrack(id, body || {});
  }

  @Delete('tracks/:id')
  @Bind(Param('id'))
  async deleteTrack(id) {
    return this.artistService.deleteTrack(id);
  }

  // ----------------------------------------------------
  // Albums Management (Artist)
  // ----------------------------------------------------
  @Post('albums')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createAlbum(body, req) {
    const userId = tryExtractUserId(req) || 'artist-1';
    return this.artistService.createAlbum(userId, body || {});
  }

  @Patch('albums/:id')
  @Bind(Param('id'), Body())
  async updateAlbum(id, body) {
    return this.artistService.updateAlbum(id, body || {});
  }

  @Delete('albums/:id')
  @Bind(Param('id'))
  async deleteAlbum(id) {
    return this.artistService.deleteAlbum(id);
  }

  @Post('albums/:id/tracks')
  @Bind(Param('id'), Body())
  @HttpCode(HttpStatus.CREATED)
  async addTrackToAlbum(id, body) {
    return this.artistService.addTrackToAlbum(id, body || {});
  }

  @Delete('albums/:id/tracks/:trackId')
  @Bind(Param('id'), Param('trackId'))
  async removeTrackFromAlbum(id, trackId) {
    return this.artistService.removeTrackFromAlbum(id, trackId);
  }
}
