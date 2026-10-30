import { Module } from '@nestjs/common';
import { TrackController } from './track.controller';
import { TracksController } from './tracks.controller';
import { FavoritesController } from './favorites.controller';
import { StreamController } from './stream.controller';
import { TrackService } from './track.service';

@Module({
  controllers: [
    TrackController,
    TracksController,
    FavoritesController,
    StreamController,
  ],
  providers: [TrackService],
  exports: [TrackService],
})
export class TrackModule {}
