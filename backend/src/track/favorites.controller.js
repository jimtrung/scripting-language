import {
  Controller,
  Dependencies,
  Bind,
  Post,
  Delete,
  Param,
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

  @Post(':trackId')
  @Bind(Param('trackId'), Req())
  @HttpCode(HttpStatus.OK)
  async addFavorite(trackId, req) {
    const { userId } = requireAuth(req);
    return this.trackService.addFavorite(userId, trackId);
  }

  @Delete(':trackId')
  @Bind(Param('trackId'), Req())
  @HttpCode(HttpStatus.OK)
  async removeFavorite(trackId, req) {
    const { userId } = requireAuth(req);
    return this.trackService.removeFavorite(userId, trackId);
  }
}
