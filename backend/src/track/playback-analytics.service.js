import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { query, isUuid } from '../database/pool';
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

    const trackRes = await query('SELECT id, duration FROM tracks WHERE id = $1', [trackId]);
    if (!trackRes.rows[0]) {
      throw new NotFoundException(`Track "${trackId}" not found`);
    }
    const resolvedDuration =
      Math.max(0, Math.round(Number(trackDuration) || Number(trackRes.rows[0].duration) || 0));

    const evaluated = evaluatePlaybackEvent({
      eventType: cleanEventType,
      listenDuration,
      trackDuration: resolvedDuration,
    });

    const safePos = Math.max(0, Math.round(Number(playbackPosition) || 0));
    const safePlayIndex = Math.max(0, Math.floor(Number(playIndex) || 0));
    const resolvedListenedAt = parseOptionalTimestamp(listenedAt);
    const dedupeKey = cleanSessionId
      ? `${cleanSessionId}:${trackId}:${safePlayIndex}`
      : null;

    let previouslyQualified = false;
    if (dedupeKey) {
      const existing = await query(
        'SELECT is_qualified_stream FROM listening_events WHERE dedupe_key = $1',
        [dedupeKey],
      );
      previouslyQualified = Boolean(existing.rows[0]?.is_qualified_stream);
    }

    const upsertRes = dedupeKey
      ? await query(
          `INSERT INTO listening_events (
             user_id, track_id, playlist_id, session_id, event_type,
             listen_duration, playback_position, track_duration,
             is_qualified_stream, completed, skipped, dedupe_key, listened_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, COALESCE($13::timestamptz, now()))
           ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL
           DO UPDATE SET
             listen_duration = GREATEST(listening_events.listen_duration, EXCLUDED.listen_duration),
             playback_position = EXCLUDED.playback_position,
             track_duration = GREATEST(listening_events.track_duration, EXCLUDED.track_duration),
             is_qualified_stream = listening_events.is_qualified_stream OR EXCLUDED.is_qualified_stream,
             completed = listening_events.completed OR EXCLUDED.completed,
             skipped = CASE
               WHEN listening_events.completed OR EXCLUDED.completed THEN FALSE
               ELSE listening_events.skipped OR EXCLUDED.skipped
             END,
             event_type = CASE
               WHEN listening_events.completed OR EXCLUDED.completed THEN 'complete'
               WHEN listening_events.is_qualified_stream OR EXCLUDED.is_qualified_stream THEN 'stream_qualified'
               ELSE EXCLUDED.event_type
             END
           RETURNING id, is_qualified_stream, completed, skipped, listen_duration`,
          [
            cleanUserId,
            trackId,
            cleanPlaylistId,
            cleanSessionId,
            evaluated.eventType,
            evaluated.listenDuration,
            safePos,
            evaluated.trackDuration,
            evaluated.isQualifiedStream,
            evaluated.completed,
            evaluated.skipped,
            dedupeKey,
            resolvedListenedAt,
          ],
        )
      : await query(
          `INSERT INTO listening_events (
             user_id, track_id, playlist_id, session_id, event_type,
             listen_duration, playback_position, track_duration,
             is_qualified_stream, completed, skipped, listened_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12::timestamptz, now()))
           RETURNING id, is_qualified_stream, completed, skipped, listen_duration`,
          [
            cleanUserId,
            trackId,
            cleanPlaylistId,
            cleanSessionId,
            evaluated.eventType,
            evaluated.listenDuration,
            safePos,
            evaluated.trackDuration,
            evaluated.isQualifiedStream,
            evaluated.completed,
            evaluated.skipped,
            resolvedListenedAt,
          ],
        );

    const row = upsertRes.rows[0];
    const newlyQualified = Boolean(row?.is_qualified_stream) && !previouslyQualified;

    if (newlyQualified) {
      await query(
        `INSERT INTO track_stats (track_id, play_count, last_played_at)
         VALUES ($1, 1, COALESCE($2::timestamptz, now()))
         ON CONFLICT (track_id) DO UPDATE
         SET play_count = track_stats.play_count + 1,
             last_played_at = GREATEST(
               COALESCE(track_stats.last_played_at, COALESCE($2::timestamptz, now())),
               COALESCE($2::timestamptz, now())
             )`,
        [trackId, resolvedListenedAt],
      );
    }

    return {
      recorded: true,
      event_id: row?.id || null,
      qualified_stream: Boolean(row?.is_qualified_stream),
      newly_qualified: newlyQualified,
      completed: Boolean(row?.completed),
      skipped: Boolean(row?.skipped),
      listen_duration: Number(row?.listen_duration || 0),
    };
  }
}
