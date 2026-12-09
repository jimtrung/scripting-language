import { Global, Module } from '@nestjs/common';
import { ImageOptimizationService } from './image-optimization.service';

@Global()
@Module({
  providers: [ImageOptimizationService],
  exports: [ImageOptimizationService],
})
export class StorageModule {}
