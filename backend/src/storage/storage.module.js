import { Global, Module } from '@nestjs/common';
import { ImageOptimizationService } from './image-optimization.service';
import { MediaCdnService } from './media-cdn.service';
import { MediaController } from './media.controller';

@Global()
@Module({
  controllers: [MediaController],
  providers: [ImageOptimizationService, MediaCdnService],
  exports: [ImageOptimizationService, MediaCdnService],
})
export class StorageModule {}
