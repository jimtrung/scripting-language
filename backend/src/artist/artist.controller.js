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
import crypto from 'crypto';
import { ArtistService } from './artist.service';
import { extractUserId, requireAuth, requireRole } from '../auth/jwt-auth.guard';
import { uploadToRustFS } from '../storage/rustfs';
import { ImageOptimizationService } from '../storage/image-optimization.service';
import {
  validateAudioUpload,
  validateImageUpload,
} from '../security/file-validation';

@Controller('artist')
@Dependencies(ArtistService, ImageOptimizationService)
export class ArtistController {
  constructor(artistService, imageOptimizationService) {
    this.artistService = artistService;
    this.imageOptimizationService =
      imageOptimizationService || new ImageOptimizationService();
  }

  // ----------------------------------------------------
  // Artist Registration Applications
  // ----------------------------------------------------
  @Post('applications')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async submitApplication(body, req) {
    const { userId } = await requireRole(req, ['listener']);
    const data = { ...(body || {}) };

    if (req && Array.isArray(req.files)) {
      const avatarFile = req.files.find((f) => f.fieldname === 'avatar');
      if (avatarFile && avatarFile.buffer) {
        validateImageUpload(avatarFile, 'avatar');
        try {
          const optimized = await this.imageOptimizationService.processAndUpload(
            avatarFile.buffer,
            {
              category: 'artist-avatar',
              entityId: userId,
            },
          );
          data.avatar_url = optimized.primaryUrl;
        } catch (err) {
          if (err?.status === 400) throw err;
          console.warn('[artist] Application avatar upload fallback:', err.message);
        }
      }
    }

    return this.artistService.submitApplication(userId, data);
  }

  @Get('applications/me')
  @Bind(Req())
  async getMyApplication(req) {
    const { userId } = await requireRole(req, ['listener', 'artist']);
    return this.artistService.getMyApplication(userId);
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
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.getArtistProfileByUser(actor.userId);
  }

  @Put('profile')
  @Bind(Body(), Req())
  async updateProfile(body, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.updateArtistProfileByUser(actor.userId, body || {});
  }

  // ----------------------------------------------------
  // Artist Stats
  // ----------------------------------------------------
  @Get('stats')
  @Bind(Req())
  async getStats(req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.getArtistStats(actor.userId);
  }

  // ----------------------------------------------------
  // Tracks Management (Artist) — declared before :id to avoid route shadowing
  // ----------------------------------------------------
  @Post('tracks/upload')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async uploadTrack(body, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    const data = { ...(body || {}) };
    const trackId = crypto.randomUUID();
    data.id = trackId;

    if (req && Array.isArray(req.files)) {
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
            console.warn('[RustFS] Artist track audio upload fallback:', err.message);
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
            const optimized = await this.imageOptimizationService.processAndUpload(
              coverFile.buffer,
              {
                category: 'track-cover',
                entityId: trackId,
              },
            );
            data.cover_url = optimized.primaryUrl;
          } catch (err) {
            if (err?.status === 400) throw err;
            console.warn('[RustFS] Artist track cover upload fallback:', err.message);
            if (!data.cover_url) {
              data.cover_url = `/covers/${trackId}${fileExt}`;
            }
          }
        } else if (!data.cover_url) {
          data.cover_url = `/covers/${trackId}${fileExt}`;
        }
      }
    }

    return this.artistService.uploadTrack(actor.userId, data);
  }

  @Get('tracks')
  @Bind(Req())
  async getArtistTracks(req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.getArtistTracks(actor.userId);
  }

  @Patch('tracks/:id')
  @Bind(Param('id'), Body(), Req())
  async updateTrack(id, body, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.updateTrack(actor.userId, actor.role, id, body || {});
  }

  @Delete('tracks/:id')
  @Bind(Param('id'), Req())
  async deleteTrack(id, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    const result = await this.artistService.deleteTrack(actor.userId, actor.role, id);
    if (result?.cover_url) {
      this.imageOptimizationService
        .deleteVariantsByUrl(result.cover_url)
        .catch(() => {});
    }
    return { message: result.message, id: result.id };
  }

  // ----------------------------------------------------
  // Playlists Management (Artist)
  // ----------------------------------------------------
  @Get('playlists')
  @Bind(Req())
  async getArtistPlaylists(req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.getArtistPlaylists(actor.userId);
  }

  @Post('playlists')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createArtistPlaylist(body, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.createArtistPlaylist(actor.userId, body || {});
  }

  @Delete('playlists/:id')
  @Bind(Param('id'), Req())
  async deleteArtistPlaylist(id, req) {
    const actor = await requireRole(req, ['artist']);
    return this.artistService.deleteArtistPlaylist(actor.userId, actor.role, id);
  }

  // ----------------------------------------------------
  // Albums Management (Artist)
  // ----------------------------------------------------
  @Post('albums')
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createAlbum(body, req) {
    const actor = await requireRole(req, ['artist', 'admin']);
    return this.artistService.createAlbum(actor.userId, body || {});
  }

  @Patch('albums/:id')
  @Bind(Param('id'), Body(), Req())
  async updateAlbum(id, body, req) {
    await requireRole(req, ['artist', 'admin']);
    return this.artistService.updateAlbum(id, body || {});
  }

  @Delete('albums/:id')
  @Bind(Param('id'), Req())
  async deleteAlbum(id, req) {
    await requireRole(req, ['artist', 'admin']);
    return this.artistService.deleteAlbum(id);
  }

  @Post('albums/:id/tracks')
  @Bind(Param('id'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async addTrackToAlbum(id, body, req) {
    await requireRole(req, ['artist', 'admin']);
    return this.artistService.addTrackToAlbum(id, body || {});
  }

  @Delete('albums/:id/tracks/:trackId')
  @Bind(Param('id'), Param('trackId'), Req())
  async removeTrackFromAlbum(id, trackId, req) {
    await requireRole(req, ['artist', 'admin']);
    return this.artistService.removeTrackFromAlbum(id, trackId);
  }

  // ----------------------------------------------------
  // Artist Directory & Follow
  // ----------------------------------------------------
  @Post()
  @Bind(Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async createArtist(body, req) {
    const actor = await requireRole(req, ['admin']);
    const name = (body && body.name) || 'Artist';
    return this.artistService.createArtist(name, actor.userId);
  }

  @Get()
  @Bind(Query('page'), Query('pageSize'))
  async findAll(page, pageSize) {
    const p = parseInt(page, 10) || 1;
    const ps = parseInt(pageSize, 10) || 20;
    return this.artistService.findAll(p, ps);
  }

  @Get(':id/tracks')
  @Bind(Param('id'))
  async getPublicTracks(id) {
    return this.artistService.getPublicArtistTracks(id);
  }

  @Get(':id/playlists')
  @Bind(Param('id'), Req())
  async getPublicPlaylists(id, req) {
    const requesterId = extractUserId(req);
    return this.artistService.getPublicArtistPlaylists(id, requesterId);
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
