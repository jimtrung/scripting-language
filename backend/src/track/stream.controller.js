import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Param,
  Query,
  Req,
  Res,
  HttpStatus,
} from '@nestjs/common';
import { TrackService } from './track.service';
import { EntitlementService, FEATURES } from '../premium/entitlement.service';
import { extractUserId } from '../auth/jwt-auth.guard';
import { isSafeMediaUrl } from '../security/file-validation';
import { isUuid, withOrmTransaction } from '../database/orm';
import { ListeningEvent, TrackStat } from '../database/models';

@Controller('stream')
@Dependencies(TrackService, EntitlementService)
export class StreamController {
  constructor(trackService, entitlementService) {
    this.trackService = trackService;
    this.entitlementService = entitlementService || null;
  }

  @Get(':trackId')
  @Bind(Param('trackId'), Query('quality'), Req(), Res())
  async streamTrack(trackId, quality, req, res) {
    // Support backward-compatible unit test signature streamTrack(trackId, res)
    let actualRes = res;
    let actualReq = req;
    let actualQuality = quality;
    if (!actualRes && quality && typeof quality.status === 'function') {
      actualRes = quality;
      actualQuality = null;
      actualReq = null;
    }

    try {
      const track = await this.trackService.findById(trackId);
      if (track && track.audio_url) {
        if (!isSafeMediaUrl(track.audio_url)) {
          return actualRes
            .status(HttpStatus.BAD_REQUEST)
            .json({ message: 'Invalid audio stream URL' });
        }

        // Enforce server-side Premium entitlements for exclusive tracks or lossless quality
        if (this.entitlementService && (track.is_premium_only || actualQuality === 'lossless')) {
          const userId = extractUserId(actualReq);
          const requiredFeature =
            actualQuality === 'lossless'
              ? FEATURES.LOSSLESS_AUDIO
              : FEATURES.PREMIUM_CONTENT;
          const allowed = userId
            ? await this.entitlementService.hasFeature(userId, requiredFeature)
            : false;
          if (!allowed) {
            return actualRes.status(HttpStatus.FORBIDDEN).json({
              statusCode: HttpStatus.FORBIDDEN,
              code: 'PREMIUM_REQUIRED',
              feature: requiredFeature,
              message:
                actualQuality === 'lossless'
                  ? 'Lossless audio requires an active Premium subscription.'
                  : 'This track is exclusive to Premium members.',
            });
          }
        }

        // Record play count & listening event asynchronously without blocking playback
        if (isUuid(track.id)) {
          const listenerId = extractUserId(actualReq);
          withOrmTransaction(async (transaction) => {
            const [stat, created] = await TrackStat.findOrCreate({
              where: { track_id: track.id },
              defaults: {
                track_id: track.id,
                play_count: 1,
                last_played_at: new Date(),
              },
              transaction,
            });
            if (!created) {
              await stat.increment('play_count', { by: 1, transaction });
              await stat.update({ last_played_at: new Date() }, { transaction });
            }
          }).catch(() => {});
          if (isUuid(listenerId)) {
            ListeningEvent.create({
              user_id: listenerId,
              track_id: track.id,
              listen_duration: Number(track.duration) || 30,
            }).catch(() => {});
          }
        }

        return actualRes.redirect(track.audio_url);
      }
      return actualRes
        .status(HttpStatus.NOT_FOUND)
        .json({ message: 'Audio stream not found' });
    } catch {
      return actualRes
        .status(HttpStatus.NOT_FOUND)
        .json({ message: 'Track not found' });
    }
  }
}
