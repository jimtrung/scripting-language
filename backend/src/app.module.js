import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller';
import { AppService } from './app.service';

import { AuthModule } from './auth/auth.module';
import { StorageModule } from './storage/storage.module';
import { PremiumModule } from './premium/premium.module';
import { UsersModule } from './users/users.module';
import { TrackModule } from './track/track.module';
import { PlaylistModule } from './playlist/playlist.module';
import { ArtistModule } from './artist/artist.module';
import { AdminModule } from './admin/admin.module';
import { SearchModule } from './search/search.module';
import { MessagingModule } from './messaging/messaging.module';
import { ReportingModule } from './reporting/reporting.module';
import { ModerationModule } from './moderation/moderation.module';
import { BackupController } from './security/backup.controller';
import { BackupService } from './security/backup.service';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'backend',
    }),
    StorageModule,
    PremiumModule,
    AuthModule,
    UsersModule,
    TrackModule,
    PlaylistModule,
    ArtistModule,
    AdminModule,
    SearchModule,
    MessagingModule,
    ReportingModule,
    ModerationModule,
  ],
  controllers: [AppController, BackupController],
  providers: [AppService, BackupService],
})
export class AppModule {}
