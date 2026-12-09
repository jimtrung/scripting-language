import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Param,
  Res,
  HttpStatus,
} from '@nestjs/common';
import { TrackService } from './track.service';
import { isSafeMediaUrl } from '../security/file-validation';

@Controller('stream')
@Dependencies(TrackService)
export class StreamController {
  constructor(trackService) {
    this.trackService = trackService;
  }

  @Get(':trackId')
  @Bind(Param('trackId'), Res())
  async streamTrack(trackId, res) {
    try {
      const track = await this.trackService.findById(trackId);
      if (track && track.audio_url) {
        if (!isSafeMediaUrl(track.audio_url)) {
          return res
            .status(HttpStatus.BAD_REQUEST)
            .json({ message: 'Invalid audio stream URL' });
        }
        return res.redirect(track.audio_url);
      }
      return res.status(HttpStatus.NOT_FOUND).json({ message: 'Audio stream not found' });
    } catch {
      return res.status(HttpStatus.NOT_FOUND).json({ message: 'Track not found' });
    }
  }
}
