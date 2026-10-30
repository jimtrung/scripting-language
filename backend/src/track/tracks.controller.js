import { Controller, Dependencies, Bind, Get, Param } from '@nestjs/common';
import { TrackService } from './track.service';

@Controller('tracks')
@Dependencies(TrackService)
export class TracksController {
  constructor(trackService) {
    this.trackService = trackService;
  }

  @Get()
  async findAll() {
    return this.trackService.findAll();
  }

  @Get(':id')
  @Bind(Param('id'))
  async findById(id) {
    return this.trackService.findById(id);
  }
}
