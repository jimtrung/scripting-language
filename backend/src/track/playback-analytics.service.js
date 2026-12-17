import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { isUuid, withOrmTransaction } from '../database/orm';
import { Track, ListeningEvent, TrackStat } from '../database/models';
import { parseOptionalTimestamp } from '../database/timestamp';

/**
 * Consistent platform-wide playback analytics definitions:
 * - Qualified Play: accumulated listen_duration >= QUALIFIED_PLAY_MIN_SECONDS (default 30s;
 *   or >= 50% of track duration for tracks < 60s, min 5s).
 * - Completion: accumulated listen_duration >= 80% of track duration (or explicit complete event with >= 50%).
 * - Skip: explicit skip event before reaching completion threshold (or < 30s and < 30% of track duration).
 * - Deduplication: keyed by idempotencyKey or `${sessionId}:${trackId}:${playIndex}` so seeking,
 *   pausing, duplicate submissions, and progress heartbeats never double-count streams or inflate play_count.
 */
export function getMetricRules() {
  const envMin = Number.parseInt(process.env.QUALIFIED_PLAY_MIN_SECONDS || '', 10);
  const qualifiedMinSeconds = Number.isFinite(envMin) && envMin >= 5 && envMin <= 300 ? envMin : 30;
  return Object.freeze({
    QUALIFIED_STREAM_MIN_SECONDS: qualifiedMinSeconds,
    SHORT_TRACK_DURATION_SECONDS: Math.max(60, qualifiedMinSeconds * 2),
    SHORT_TRACK_QUALIFY_RATIO: 0.5,
    MIN_SHORT_TRACK_SECONDS: 5,
    COMPLETION_RATIO: 0.8,
    SKIP_MAX_SECONDS: qualifiedMinSeconds,
    SKIP_MAX_RATIO: 0.3,
  });
}

export const METRIC_RULES = getMetricRules();

const EVENT_TYPE_ALIASES = {
  play_start: 'play_start',
  play_started: 'play_start',
  PLAY_STARTED: 'play_start',
  stream_qualified: 'stream_qualified',
  progress: 'progress',
  play_progress: 'progress',
  PLAY_PROGRESS: 'progress',
  complete: 'complete',
  play_completed: 'complete',
  PLAY_COMPLETED: 'complete',
  skip: 'skip',
  play_skipped: 'skip',
  PLAY_SKIPPED: 'skip',
};

export function normalizePlaybackEventType(raw) {
  if (!raw) return 'progress';
  const key = String(raw).trim();
  return EVENT_TYPE_ALIASES[key] || EVENT_TYPE_ALIASES[key.toLowerCase()] || 'progress';
}

export function evaluatePlaybackEvent({
  eventType = 'progress',
  listenDuration = 0,
  trackDuration = 0,
}) {
  const rules = getMetricRules();
  const normalizedInput = normalizePlaybackEventType(eventType);
  const safeDuration = Math.max(0, Math.round(Number(trackDuration) || 0));
  const rawListen = Math.max(0, Math.round(Number(listenDuration) || 0));
  // Anti-inflation cap: listening duration cannot wildly exceed track duration
  const maxReasonableListen =
    safeDuration > 0 ? Math.min(3600, Math.round(safeDuration * 1.1) + 5) : 3600;
  const safeListen = Math.min(rawListen, maxReasonableListen);

  const qualifyThreshold =
    safeDuration > 0 && safeDuration < rules.SHORT_TRACK_DURATION_SECONDS
      ? Math.max(
          rules.MIN_SHORT_TRACK_SECONDS,
          Math.floor(safeDuration * rules.SHORT_TRACK_QUALIFY_RATIO),
        )
      : rules.QUALIFIED_STREAM_MIN_SECONDS;

  const completionPercentage =
    safeDuration > 0
      ? Number(Math.min(100, (safeListen / safeDuration) * 100).toFixed(2))
      : normalizedInput === 'complete'
        ? 100
        : 0;

  const isQualifiedStream =
    safeListen >= qualifyThreshold ||
    (normalizedInput === 'complete' && safeListen >= rules.MIN_SHORT_TRACK_SECONDS);

  const completed =
    normalizedInput === 'complete' ||
    (safeDuration > 0 && safeListen >= Math.floor(safeDuration * rules.COMPLETION_RATIO));

  const skipped =
    !completed &&
    normalizedInput === 'skip' &&
    (safeDuration === 0 ||
      safeListen < Math.floor(safeDuration * rules.COMPLETION_RATIO));

  const normalizedType = completed
    ? 'complete'
    : skipped
      ? 'skip'
      : isQualifiedStream
        ? 'stream_qualified'
        : normalizedInput;

  return {
    eventType: normalizedType,
    listenDuration: safeListen,
    trackDuration: safeDuration,
    completionPercentage,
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
    idempotencyKey = null,
    eventType = 'progress',
    listenDuration = 0,
    playbackPosition = 0,
    trackDuration = 0,
    listenedAt = null,
  }) {
    if (!isUuid(trackId)) {
      throw new BadRequestException('Invalid trackId');
    }
    const cleanEventType = normalizePlaybackEventType(eventType);
    const cleanPlaylistId = isUuid(playlistId) ? playlistId : null;
    const cleanUserId = isUuid(userId) ? userId : null;
    const cleanSessionId =
      typeof sessionId === 'string' && sessionId.trim()
        ? sessionId.trim().slice(0, 128)
        : null;
    const cleanIdempotencyKey =
      typeof idempotencyKey === 'string' && idempotencyKey.trim()
        ? idempotencyKey.trim().slice(0, 160)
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
    const dedupeKey =
      cleanIdempotencyKey ||
      (cleanSessionId ? `${cleanSessionId}:${trackId}:${safePlayIndex}` : null);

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
          const nextListen = Math.max(
            Number(existing.listen_duration || 0),
            evaluated.listenDuration,
          );
          const nextDuration = Math.max(
            Number(existing.track_duration || 0),
            evaluated.trackDuration,
          );
          const nextCompleted = Boolean(existing.completed) || evaluated.completed;
          const nextQualified =
            Boolean(existing.is_qualified_stream) || evaluated.isQualifiedStream;
          const nextSkipped = nextCompleted
            ? false
            : Boolean(existing.skipped) || evaluated.skipped;
          const nextEventType = nextCompleted
            ? 'complete'
            : nextSkipped && !nextQualified
              ? 'skip'
              : nextQualified
                ? 'stream_qualified'
                : evaluated.eventType;
          const nextCompletionPct =
            nextDuration > 0
              ? Number(Math.min(100, (nextListen / nextDuration) * 100).toFixed(2))
              : nextCompleted
                ? 100
                : Math.max(Number(existing.completion_percentage || 0), evaluated.completionPercentage);

          eventRecord = await existing.update(
            {
              playlist_id: existing.playlist_id || cleanPlaylistId,
              listen_duration: nextListen,
              playback_position: safePos,
              track_duration: nextDuration,
              completion_percentage: nextCompletionPct,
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
              completion_percentage: evaluated.completionPercentage,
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
            completion_percentage: evaluated.completionPercentage,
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
        event_type: eventRecord?.event_type || evaluated.eventType,
        qualified_stream: Boolean(eventRecord?.is_qualified_stream),
        newly_qualified: newlyQualified,
        completed: Boolean(eventRecord?.completed),
        skipped: Boolean(eventRecord?.skipped),
        listen_duration: Number(eventRecord?.listen_duration || 0),
        completion_percentage: Number(eventRecord?.completion_percentage || 0),
      };
    });
  }
}
