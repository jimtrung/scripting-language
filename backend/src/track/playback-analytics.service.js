import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { isUuid, withOrmTransaction } from '../database/orm';
import { Track, ListeningEvent, TrackStat } from '../database/models';
import { parseOptionalTimestamp } from '../database/timestamp';

/**
 * Consistent platform-wide playback analytics definitions:
 * - Qualified Stream: accumulated listen_duration >= 30s (or >= 50% of track duration for tracks < 60s, min 5s).
 * - Completion: accumulated listen_duration >= 80% of track duration (or explicit 'complete' event with >= 50%).
 * - Skip: explicit 'skip' event where listen_duration < 30s and < 30% of track duration.
 * - Deduplication: keyed by `${sessionId}:${trackId}:${playIndex}` so seeking, pausing, and progress heartbeats
 *   never double-count streams or inflate play_count.
 */
export const METRIC_RULES = Object.freeze({
  QUALIFIED_STREAM_MIN_SECONDS: 30,
  SHORT_TRACK_DURATION_SECONDS: 60,
  SHORT_TRACK_QUALIFY_RATIO: 0.5,
  MIN_SHORT_TRACK_SECONDS: 5,
  COMPLETION_RATIO: 0.8,
  SKIP_MAX_SECONDS: 30,
  SKIP_MAX_RATIO: 0.3,
});

const VALID_EVENT_TYPES = new Set([
  'play_start',
  'stream_qualified',
  'progress',
  'complete',
  'skip',
]);

export function evaluatePlaybackEvent({
  eventType = 'progress',
  listenDuration = 0,
  trackDuration = 0,
}) {
  const safeListen = Math.max(0, Math.round(Number(listenDuration) || 0));
  const safeDuration = Math.max(0, Math.round(Number(trackDuration) || 0));

  const qualifyThreshold =
    safeDuration > 0 && safeDuration < METRIC_RULES.SHORT_TRACK_DURATION_SECONDS
      ? Math.max(
          METRIC_RULES.MIN_SHORT_TRACK_SECONDS,
          Math.floor(safeDuration * METRIC_RULES.SHORT_TRACK_QUALIFY_RATIO),
        )
      : METRIC_RULES.QUALIFIED_STREAM_MIN_SECONDS;

  const isQualifiedStream =
    safeListen >= qualifyThreshold ||
    (eventType === 'complete' && safeListen >= METRIC_RULES.MIN_SHORT_TRACK_SECONDS);

  const completed =
    eventType === 'complete' ||
    (safeDuration > 0 && safeListen >= Math.floor(safeDuration * METRIC_RULES.COMPLETION_RATIO));

  const skipped =
    !completed &&
    eventType === 'skip' &&
    safeListen < METRIC_RULES.SKIP_MAX_SECONDS &&
    (safeDuration === 0 || safeListen < Math.floor(safeDuration * METRIC_RULES.SKIP_MAX_RATIO));

  const normalizedType = completed
    ? 'complete'
    : skipped
      ? 'skip'
      : isQualifiedStream
        ? 'stream_qualified'
        : eventType;

  return {
    eventType: normalizedType,
    listenDuration: safeListen,
    trackDuration: safeDuration,
    isQualifiedStream,
    completed,
    skipped,
  };
}

@Injectable()
export class PlaybackAnalyticsService {
  async recordPlaybackEvent({
    userId = null,
    trackId,
    playlistId = null,
    sessionId = null,
    playIndex = 0,
    eventType = 'progress',
    listenDuration = 0,
    playbackPosition = 0,
    trackDuration = 0,
    listenedAt = null,
  }) {
    if (!isUuid(trackId)) {
      throw new BadRequestException('Invalid trackId');
    }
    const cleanEventType = VALID_EVENT_TYPES.has(eventType) ? eventType : 'progress';
    const cleanPlaylistId = isUuid(playlistId) ? playlistId : null;
    const cleanUserId = isUuid(userId) ? userId : null;
    const cleanSessionId =
      typeof sessionId === 'string' && sessionId.trim()
        ? sessionId.trim().slice(0, 128)
        : null;

    const track = await Track.findByPk(trackId, { attributes: ['id', 'duration'] });
    if (!track) {
      throw new NotFoundException(`Track "${trackId}" not found`);
    }
    const resolvedDuration = Math.max(
      0,
      Math.round(Number(trackDuration) || Number(track.duration) || 0),
    );

    const evaluated = evaluatePlaybackEvent({
      eventType: cleanEventType,
      listenDuration,
      trackDuration: resolvedDuration,
    });

    const safePos = Math.max(0, Math.round(Number(playbackPosition) || 0));
    const safePlayIndex = Math.max(0, Math.floor(Number(playIndex) || 0));
    const resolvedListenedAt = parseOptionalTimestamp(listenedAt);
    const effectiveTimestamp = resolvedListenedAt ? new Date(resolvedListenedAt) : new Date();
    const dedupeKey = cleanSessionId
      ? `${cleanSessionId}:${trackId}:${safePlayIndex}`
      : null;

    return withOrmTransaction(async (transaction) => {
      let previouslyQualified = false;
      let eventRecord;

      if (dedupeKey) {
        const existing = await ListeningEvent.findOne({
          where: { dedupe_key: dedupeKey },
          lock: transaction.LOCK.UPDATE,
          transaction,
        });
        previouslyQualified = Boolean(existing?.is_qualified_stream);

        if (existing) {
          const nextCompleted = Boolean(existing.completed) || evaluated.completed;
          const nextQualified =
            Boolean(existing.is_qualified_stream) || evaluated.isQualifiedStream;
          const nextSkipped = nextCompleted
            ? false
            : Boolean(existing.skipped) || evaluated.skipped;
          const nextEventType = nextCompleted
            ? 'complete'
            : nextQualified
              ? 'stream_qualified'
              : evaluated.eventType;

          eventRecord = await existing.update(
            {
              listen_duration: Math.max(
                Number(existing.listen_duration || 0),
                evaluated.listenDuration,
              ),
              playback_position: safePos,
              track_duration: Math.max(
                Number(existing.track_duration || 0),
                evaluated.trackDuration,
              ),
              is_qualified_stream: nextQualified,
              completed: nextCompleted,
              skipped: nextSkipped,
              event_type: nextEventType,
            },
            { transaction },
          );
        } else {
          eventRecord = await ListeningEvent.create(
            {
              user_id: cleanUserId,
              track_id: trackId,
              playlist_id: cleanPlaylistId,
              session_id: cleanSessionId,
              event_type: evaluated.eventType,
              listen_duration: evaluated.listenDuration,
              playback_position: safePos,
              track_duration: evaluated.trackDuration,
              is_qualified_stream: evaluated.isQualifiedStream,
              completed: evaluated.completed,
              skipped: evaluated.skipped,
              dedupe_key: dedupeKey,
              listened_at: effectiveTimestamp,
            },
            { transaction },
          );
        }
      } else {
        eventRecord = await ListeningEvent.create(
          {
            user_id: cleanUserId,
            track_id: trackId,
            playlist_id: cleanPlaylistId,
            session_id: cleanSessionId,
            event_type: evaluated.eventType,
            listen_duration: evaluated.listenDuration,
            playback_position: safePos,
            track_duration: evaluated.trackDuration,
            is_qualified_stream: evaluated.isQualifiedStream,
            completed: evaluated.completed,
            skipped: evaluated.skipped,
            listened_at: effectiveTimestamp,
          },
          { transaction },
        );
      }

      const newlyQualified =
        Boolean(eventRecord?.is_qualified_stream) && !previouslyQualified;

      if (newlyQualified) {
        const [stat, created] = await TrackStat.findOrCreate({
          where: { track_id: trackId },
          defaults: {
            track_id: trackId,
            play_count: 1,
            last_played_at: effectiveTimestamp,
          },
          transaction,
        });
        if (!created) {
          const nextLastPlayed =
            stat.last_played_at && new Date(stat.last_played_at) > effectiveTimestamp
              ? stat.last_played_at
              : effectiveTimestamp;
          await stat.increment('play_count', { by: 1, transaction });
          await stat.update({ last_played_at: nextLastPlayed }, { transaction });
        }
      }

      return {
        recorded: true,
        event_id: eventRecord?.id || null,
        qualified_stream: Boolean(eventRecord?.is_qualified_stream),
        newly_qualified: newlyQualified,
        completed: Boolean(eventRecord?.completed),
        skipped: Boolean(eventRecord?.skipped),
        listen_duration: Number(eventRecord?.listen_duration || 0),
      };
    });
  }
}
