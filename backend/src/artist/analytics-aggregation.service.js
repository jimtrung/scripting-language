import crypto from 'crypto';
import { Injectable } from '@nestjs/common';
import { Op } from '../database/orm';
import {
  ListeningEvent,
  UserLikesTrack,
  PlaylistTrack,
  TrackDailyAnalytics,
} from '../database/models';
import { getRedisClient } from '../auth/otp-store';

const AGGREGATION_INTERVAL_MS = 10 * 60 * 1000; // every 10 minutes
const LOCK_KEY = 'resonance:analytics:daily-aggregation:lock';
const LOCK_TTL_MS = 120_000;

function toUtcDateKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  return d.toISOString().slice(0, 10);
}

function getReadyRedis() {
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const client = getRedisClient();
    if (client && client.status === 'ready') return client;
  } catch {
    // fallback to in-memory lock
  }
  return null;
}

/**
 * Idempotent daily analytics aggregator that materializes raw playback events,
 * track likes, and playlist additions into `track_daily_analytics`.
 * Safe to rerun for any date range without double-counting.
 */
@Injectable()
export class AnalyticsAggregationService {
  constructor() {
    this._timer = null;
    this._inMemoryLock = false;
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;

    // Non-blocking startup catch-up for the last 30 days
    setTimeout(() => {
      const end = new Date();
      const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
      this.runScheduledAggregation(start, end).catch((err) => {
        console.warn('[AnalyticsAggregation] Initial catch-up skipped:', err?.message || err);
      });
    }, 5000).unref?.();

    this._timer = setInterval(() => {
      const end = new Date();
      const start = new Date(end.getTime() - 2 * 24 * 60 * 60 * 1000);
      this.runScheduledAggregation(start, end).catch((err) => {
        console.warn('[AnalyticsAggregation] Periodic run skipped:', err?.message || err);
      });
    }, AGGREGATION_INTERVAL_MS);

    if (typeof this._timer.unref === 'function') {
      this._timer.unref();
    }
  }

  onModuleDestroy() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async _acquireLock(token) {
    const redis = getReadyRedis();
    if (redis) {
      try {
        const res = await redis.set(LOCK_KEY, token, 'PX', LOCK_TTL_MS, 'NX');
        return res === 'OK';
      } catch {
        // fall through to memory lock
      }
    }
    if (this._inMemoryLock) return false;
    this._inMemoryLock = true;
    return true;
  }

  async _releaseLock(token) {
    const redis = getReadyRedis();
    if (redis) {
      try {
        const current = await redis.get(LOCK_KEY);
        if (current === token) {
          await redis.del(LOCK_KEY);
        }
      } catch {
        // ignore
      }
    }
    this._inMemoryLock = false;
  }

  async runScheduledAggregation(startDate, endDate) {
    const token = crypto.randomUUID();
    const acquired = await this._acquireLock(token);
    if (!acquired) {
      return { skipped: true, reason: 'lock_held' };
    }
    try {
      return await this.aggregateDateRange(startDate, endDate);
    } finally {
      await this._releaseLock(token);
    }
  }

  /**
   * Idempotently aggregates raw events for [startDate, endDate] (inclusive by UTC day)
   * into `track_daily_analytics`.
   */
  async aggregateDateRange(startDate, endDate, { trackIds = null } = {}) {
    const start = new Date(startDate);
    start.setUTCHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setUTCHours(23, 59, 59, 999);

    const eventWhere = { listened_at: { [Op.between]: [start, end] } };
    const likeWhere = { created_at: { [Op.between]: [start, end] } };
    const playlistWhere = { added_at: { [Op.between]: [start, end] } };

    if (Array.isArray(trackIds) && trackIds.length > 0) {
      eventWhere.track_id = { [Op.in]: trackIds };
      likeWhere.track_id = { [Op.in]: trackIds };
      playlistWhere.track_id = { [Op.in]: trackIds };
    }

    const [events, likes, playlistAdds] = await Promise.all([
      ListeningEvent.findAll({
        where: eventWhere,
        attributes: [
          'track_id',
          'user_id',
          'session_id',
          'listened_at',
          'listen_duration',
          'is_qualified_stream',
          'completed',
          'skipped',
        ],
      }),
      UserLikesTrack.findAll({
        where: likeWhere,
        attributes: ['track_id', 'created_at'],
      }),
      PlaylistTrack.findAll({
        where: playlistWhere,
        attributes: ['track_id', 'added_at'],
      }),
    ]);

    const buckets = new Map();
    const ensureBucket = (trackId, dateKey) => {
      const key = `${trackId}:${dateKey}`;
      if (!buckets.has(key)) {
        buckets.set(key, {
          track_id: trackId,
          analytics_date: dateKey,
          total_plays: 0,
          qualified_plays: 0,
          authUsers: new Set(),
          anonSessions: new Set(),
          total_listening_time: 0,
          likes: 0,
          playlist_additions: 0,
          completed_plays: 0,
          skipped_plays: 0,
        });
      }
      return buckets.get(key);
    };

    for (const ev of events) {
      const dateKey = toUtcDateKey(ev.listened_at);
      const b = ensureBucket(ev.track_id, dateKey);
      b.total_plays += 1;
      if (ev.is_qualified_stream) b.qualified_plays += 1;
      if (ev.completed) b.completed_plays += 1;
      if (ev.skipped) b.skipped_plays += 1;
      b.total_listening_time += Math.max(0, Number(ev.listen_duration || 0));
      if (ev.user_id) {
        b.authUsers.add(ev.user_id);
      } else if (ev.session_id) {
        b.anonSessions.add(ev.session_id);
      }
    }

    for (const lk of likes) {
      const dateKey = toUtcDateKey(lk.created_at);
      const b = ensureBucket(lk.track_id, dateKey);
      b.likes += 1;
    }

    for (const pa of playlistAdds) {
      const dateKey = toUtcDateKey(pa.added_at);
      const b = ensureBucket(pa.track_id, dateKey);
      b.playlist_additions += 1;
    }

    const now = new Date();
    let upserted = 0;

    for (const b of buckets.values()) {
      const payload = {
        track_id: b.track_id,
        analytics_date: b.analytics_date,
        total_plays: b.total_plays,
        qualified_plays: b.qualified_plays,
        unique_listeners: b.authUsers.size,
        anonymous_sessions: b.anonSessions.size,
        total_listening_time: b.total_listening_time,
        likes: b.likes,
        playlist_additions: b.playlist_additions,
        completed_plays: b.completed_plays,
        skipped_plays: b.skipped_plays,
        updated_at: now,
      };

      const [record, created] = await TrackDailyAnalytics.findOrCreate({
        where: {
          track_id: b.track_id,
          analytics_date: b.analytics_date,
        },
        defaults: payload,
      });

      if (!created) {
        await record.update(payload);
      }
      upserted += 1;
    }

    return {
      skipped: false,
      startDate: toUtcDateKey(start),
      endDate: toUtcDateKey(end),
      bucketsProcessed: upserted,
    };
  }
}
