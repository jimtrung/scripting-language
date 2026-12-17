import { Module } from '@nestjs/common';
import { TrackController } from './track.controller';
import { TracksController } from './tracks.controller';
import { PlayEventsController } from './play-events.controller';
import { FavoritesController } from './favorites.controller';
import { StreamController } from './stream.controller';
import { TrackService } from './track.service';
import { PlaybackAnalyticsService } from './playback-analytics.service';

@Module({
  controllers: [
    TrackController,
    TracksController,
    PlayEventsController,
    FavoritesController,
    StreamController,
  ],
  providers: [TrackService, PlaybackAnalyticsService],
  exports: [TrackService, PlaybackAnalyticsService],
})
export class TrackModule {}
