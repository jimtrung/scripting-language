import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ArtistController } from './artist.controller';
import { ArtistAnalyticsController } from './artist-analytics.controller';
import { ArtistService } from './artist.service';
import { ArtistAnalyticsService } from './artist-analytics.service';
import { AnalyticsAggregationService } from './analytics-aggregation.service';

@Module({
  imports: [AuthModule],
  controllers: [ArtistController, ArtistAnalyticsController],
  providers: [ArtistService, ArtistAnalyticsService, AnalyticsAggregationService],
  exports: [ArtistService, ArtistAnalyticsService, AnalyticsAggregationService],
})
export class ArtistModule {}
