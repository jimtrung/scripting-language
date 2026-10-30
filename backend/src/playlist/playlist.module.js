import { Module } from '@nestjs/common';
import { PlaylistController } from './playlist.controller';
import { PlaylistsController } from './playlists.controller';
import { PlaylistService } from './playlist.service';

@Module({
  controllers: [PlaylistController, PlaylistsController],
  providers: [PlaylistService],
  exports: [PlaylistService],
})
export class PlaylistModule {}
