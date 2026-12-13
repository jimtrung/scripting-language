import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { TrackService } from './track.service';
import { requireAuth } from '../auth/jwt-auth.guard';

@Controller('favorites')
@Dependencies(TrackService)
export class FavoritesController {
  constructor(trackService) {
    this.trackService = trackService;
  }

  @Get()
  @Bind(Req())
  async getFavorites(req) {
    const { userId } = requireAuth(req);
    return this.trackService.getFavorites(userId);
  }

  @Post(':trackId')
  @Bind(Param('trackId'), Body(), Req())
  @HttpCode(HttpStatus.OK)
  async addFavorite(trackId, body, req) {
    const { userId } = requireAuth(req);
    return this.trackService.addFavorite(
      userId,
      trackId,
      body?.created_at || body?.createdAt || null,
    );
  }

  @Delete(':trackId')
  @Bind(Param('trackId'), Req())
  @HttpCode(HttpStatus.OK)
  async removeFavorite(trackId, req) {
    const { userId } = requireAuth(req);
    return this.trackService.removeFavorite(userId, trackId);
  }
}
