import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { query, isUuid } from '../database/pool';
import { ensureAnalyticsSchema } from '../database/analytics-schema';
import { METRIC_RULES } from '../track/playback-analytics.service';

const CACHE_TTL_MS = 30_000;
const analyticsCache = new Map();
let schemaReadyPromise = null;

const VALID_PRESETS = new Set(['today', '7d', '30d', '90d', '12m', 'custom']);
const VALID_GRANULARITIES = new Set(['day', 'week', 'month']);
const VALID_TRACK_STATUSES = new Set(['published', 'hidden', 'removed']);
const VALID_ALBUM_STATUSES = new Set(['published', 'hidden', 'removed']);
const VALID_PLAYLIST_STATUSES = new Set(['active', 'reported', 'hidden', 'removed']);

export function resolveDateRange({
  range = '30d',
  startDate = null,
  endDate = null,
  granularity = null,
} = {}) {
  const preset = String(range || '30d').toLowerCase();
  if (!VALID_PRESETS.has(preset)) {
    throw new BadRequestException(
      `Invalid range "${range}". Allowed: today, 7d, 30d, 90d, 12m, custom`,
    );
  }

  const now = new Date();
  let start;
  let end = now;

  if (preset === 'custom') {
    if (!startDate || !endDate) {
      throw new BadRequestException(
        'Custom range requires both startDate and endDate (ISO 8601)',
      );
    }
    start = new Date(startDate);
    end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Invalid startDate or endDate format');
    }
    if (end < start) {
      throw new BadRequestException('endDate must be greater than or equal to startDate');
    }
    const maxSpanMs = 366 * 2 * 24 * 60 * 60 * 1000;
    if (end.getTime() - start.getTime() > maxSpanMs) {
      throw new BadRequestException('Date range cannot exceed 2 years');
    }
  } else if (preset === 'today') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  } else if (preset === '7d') {
    start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (preset === '30d') {
    start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  } else if (preset === '90d') {
    start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  } else {
    start = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  }

  const spanMs = Math.max(end.getTime() - start.getTime(), 24 * 60 * 60 * 1000);
  const prevEnd = new Date(start.getTime());
  const prevStart = new Date(start.getTime() - spanMs);

  let resolvedGranularity = granularity ? String(granularity).toLowerCase() : null;
  if (resolvedGranularity && !VALID_GRANULARITIES.has(resolvedGranularity)) {
    throw new BadRequestException(
      `Invalid granularity "${granularity}". Allowed: day, week, month`,
    );
  }
  if (!resolvedGranularity) {
    if (spanMs <= 45 * 24 * 60 * 60 * 1000) resolvedGranularity = 'day';
    else if (spanMs <= 180 * 24 * 60 * 60 * 1000) resolvedGranularity = 'week';
    else resolvedGranularity = 'month';
  }

  return {
    preset,
    start: start.toISOString(),
    end: end.toISOString(),
    prevStart: prevStart.toISOString(),
    prevEnd: prevEnd.toISOString(),
    granularity: resolvedGranularity,
  };
}

export function parsePagination({ page = 1, limit = 20 } = {}) {
  const p = Number.parseInt(String(page ?? 1), 10);
  const l = Number.parseInt(String(limit ?? 20), 10);
  if (!Number.isFinite(p) || p < 1) {
    throw new BadRequestException('page must be a positive integer');
  }
  if (!Number.isFinite(l) || l < 1 || l > 100) {
    throw new BadRequestException('limit must be an integer between 1 and 100');
  }
  return { page: p, limit: l, offset: (p - 1) * l };
}

export function computeDelta(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev === 0) {
    return {
      value: cur,
      previous: prev,
      change_percent: cur > 0 ? 100 : 0,
      trend: cur > 0 ? 'up' : 'flat',
    };
  }
  const pct = Number((((cur - prev) / prev) * 100).toFixed(1));
  return {
    value: cur,
    previous: prev,
    change_percent: pct,
    trend: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
  };
}

@Injectable()
export class AdminAnalyticsService {
  invalidateCache() {
    analyticsCache.clear();
  }

  async _ensureSchemaReady() {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return;
    }
    if (!schemaReadyPromise) {
      schemaReadyPromise = ensureAnalyticsSchema().catch(() => {
        schemaReadyPromise = null;
      });
    }
    await schemaReadyPromise;
  }

  async _cached(key, loader) {
    const hit = analyticsCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
    const value = await loader();
    analyticsCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
  }

  async recordAuditLog({
    actorId,
    actorRole = 'admin',
    action,
    targetType,
    targetId = null,
    details = {},
    ipAddress = null,
  }) {
    try {
      await query(
        `INSERT INTO admin_audit_logs
           (actor_id, actor_role, action, target_type, target_id, details_json, ip_address)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [
          isUuid(actorId) ? actorId : null,
          actorRole,
          action,
          targetType,
          targetId ? String(targetId) : null,
          JSON.stringify(details || {}),
          ipAddress || null,
        ],
      );
    } catch {
      // Never block an admin operation if audit table is unavailable in minimal test schemas
    }
  }

  /**
   * GET /admin/analytics/overview
   * All 10 platform KPIs with current vs previous equivalent period deltas.
   */
  async getOverview(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `overview:${win.preset}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const [
        totalsRes,
        backupsStorageRes,
        periodUsersRes,
        periodTracksRes,
        periodAlbumsRes,
        periodArtistsRes,
        periodPlaylistsRes,
        periodListeningRes,
      ] = await Promise.all([
        query(
          `SELECT
             (SELECT COUNT(*)::int FROM users) AS total_users,
             (SELECT COUNT(*)::int FROM tracks WHERE COALESCE(status, 'published') != 'removed') AS total_tracks,
             (SELECT COUNT(*)::int FROM albums WHERE COALESCE(status, 'published') != 'removed') AS total_albums,
             (SELECT COUNT(*)::int FROM artists) AS total_artists,
             (SELECT COUNT(*)::int FROM playlists WHERE COALESCE(status, 'active') != 'removed') AS total_playlists,
             (SELECT COALESCE(SUM(file_size_bytes), 0)::bigint FROM tracks) AS tracks_storage_bytes,
             (SELECT COALESCE(SUM(play_count), 0)::bigint FROM track_stats) AS lifetime_streams`,
        ),
        query(
          `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS backups_storage_bytes FROM database_backups`,
        ).catch(() => ({ rows: [{ backups_storage_bytes: 0 }] })),
        query(
          `SELECT
             COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2)::int AS cur,
             COUNT(*) FILTER (WHERE created_at >= $3 AND created_at < $4)::int AS prev
           FROM users`,
          [win.start, win.end, win.prevStart, win.prevEnd],
        ),
        query(
          `SELECT
             COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2)::int AS cur,
             COUNT(*) FILTER (WHERE created_at >= $3 AND created_at < $4)::int AS prev
           FROM tracks`,
          [win.start, win.end, win.prevStart, win.prevEnd],
        ),
        query(
          `SELECT
             COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2)::int AS cur,
             COUNT(*) FILTER (WHERE created_at >= $3 AND created_at < $4)::int AS prev
           FROM albums`,
          [win.start, win.end, win.prevStart, win.prevEnd],
        ),
        query(
          `SELECT
             COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2)::int AS cur,
             COUNT(*) FILTER (WHERE created_at >= $3 AND created_at < $4)::int AS prev
           FROM artists`,
          [win.start, win.end, win.prevStart, win.prevEnd],
        ),
        query(
          `SELECT
             COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2)::int AS cur,
             COUNT(*) FILTER (WHERE created_at >= $3 AND created_at < $4)::int AS prev
           FROM playlists`,
          [win.start, win.end, win.prevStart, win.prevEnd],
        ),
        query(
          `SELECT
             COUNT(DISTINCT user_id) FILTER (WHERE listened_at >= $1 AND listened_at <= $2 AND user_id IS NOT NULL)::int AS active_users_cur,
             COUNT(DISTINCT user_id) FILTER (WHERE listened_at >= $3 AND listened_at < $4 AND user_id IS NOT NULL)::int AS active_users_prev,
             COUNT(DISTINCT COALESCE(session_id, id::text)) FILTER (WHERE listened_at >= $1 AND listened_at <= $2)::int AS sessions_cur,
             COUNT(DISTINCT COALESCE(session_id, id::text)) FILTER (WHERE listened_at >= $3 AND listened_at < $4)::int AS sessions_prev,
             COUNT(*) FILTER (WHERE listened_at >= $1 AND listened_at <= $2 AND COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS streams_cur,
             COUNT(*) FILTER (WHERE listened_at >= $3 AND listened_at < $4 AND COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS streams_prev,
             COALESCE(SUM(listen_duration) FILTER (WHERE listened_at >= $1 AND listened_at <= $2), 0)::bigint AS duration_cur,
             COALESCE(SUM(listen_duration) FILTER (WHERE listened_at >= $3 AND listened_at < $4), 0)::bigint AS duration_prev
           FROM listening_events`,
          [win.start, win.end, win.prevStart, win.prevEnd],
        ),
      ]);

      const t = totalsRes.rows[0] || {};
      const l = periodListeningRes.rows[0] || {};
      const backupsBytes = Number(backupsStorageRes.rows[0]?.backups_storage_bytes || 0);
      const storageBytes = Number(t.tracks_storage_bytes || 0) + backupsBytes;

      return {
        range: win,
        kpis: {
          total_users: {
            total: Number(t.total_users || 0),
            ...computeDelta(periodUsersRes.rows[0]?.cur, periodUsersRes.rows[0]?.prev),
          },
          active_users: computeDelta(l.active_users_cur, l.active_users_prev),
          total_tracks: {
            total: Number(t.total_tracks || 0),
            ...computeDelta(periodTracksRes.rows[0]?.cur, periodTracksRes.rows[0]?.prev),
          },
          total_albums: {
            total: Number(t.total_albums || 0),
            ...computeDelta(periodAlbumsRes.rows[0]?.cur, periodAlbumsRes.rows[0]?.prev),
          },
          total_artists: {
            total: Number(t.total_artists || 0),
            ...computeDelta(periodArtistsRes.rows[0]?.cur, periodArtistsRes.rows[0]?.prev),
          },
          total_playlists: {
            total: Number(t.total_playlists || 0),
            ...computeDelta(periodPlaylistsRes.rows[0]?.cur, periodPlaylistsRes.rows[0]?.prev),
          },
          listening_sessions: computeDelta(l.sessions_cur, l.sessions_prev),
          total_streams: {
            lifetime: Number(t.lifetime_streams || 0),
            ...computeDelta(l.streams_cur, l.streams_prev),
          },
          listening_duration_seconds: computeDelta(l.duration_cur, l.duration_prev),
          storage_usage_bytes: {
            value: storageBytes,
            tracks_bytes: Number(t.tracks_storage_bytes || 0),
            backups_bytes: backupsBytes,
          },
        },
        metric_definitions: METRIC_RULES,
      };
    });
  }

  /**
   * GET /admin/analytics/streams
   * Time-series trends (streams, duration, registrations, active users, uploads, playlists) + 7x24 heatmap.
   */
  async getStreamsAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `streams:${win.preset}:${win.granularity}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const trunc = win.granularity; // strictly validated: 'day' | 'week' | 'month'
      const [streamsSeries, usersSeries, uploadsSeries, playlistsSeries, heatmapRes] =
        await Promise.all([
          query(
            `SELECT
               date_trunc('${trunc}', listened_at) AS bucket,
               COUNT(*) FILTER (WHERE COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS streams,
               COALESCE(SUM(listen_duration), 0)::bigint AS duration_seconds,
               COUNT(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL)::int AS active_users,
               COUNT(DISTINCT COALESCE(session_id, id::text))::int AS sessions,
               COUNT(*) FILTER (WHERE completed = TRUE)::int AS completions,
               COUNT(*) FILTER (WHERE skipped = TRUE)::int AS skips
             FROM listening_events
             WHERE listened_at >= $1 AND listened_at <= $2
             GROUP BY bucket
             ORDER BY bucket ASC`,
            [win.start, win.end],
          ),
          query(
            `SELECT
               date_trunc('${trunc}', created_at) AS bucket,
               COUNT(*)::int AS registrations
             FROM users
             WHERE created_at >= $1 AND created_at <= $2
             GROUP BY bucket
             ORDER BY bucket ASC`,
            [win.start, win.end],
          ),
          query(
            `SELECT
               date_trunc('${trunc}', created_at) AS bucket,
               COUNT(*)::int AS uploads
             FROM tracks
             WHERE created_at >= $1 AND created_at <= $2
             GROUP BY bucket
             ORDER BY bucket ASC`,
            [win.start, win.end],
          ),
          query(
            `SELECT
               date_trunc('${trunc}', created_at) AS bucket,
               COUNT(*)::int AS playlists_created
             FROM playlists
             WHERE created_at >= $1 AND created_at <= $2
             GROUP BY bucket
             ORDER BY bucket ASC`,
            [win.start, win.end],
          ),
          query(
            `SELECT
               EXTRACT(DOW FROM listened_at)::int AS day_of_week,
               EXTRACT(HOUR FROM listened_at)::int AS hour_of_day,
               COUNT(*) FILTER (WHERE COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS streams,
               COALESCE(SUM(listen_duration), 0)::bigint AS duration_seconds
             FROM listening_events
             WHERE listened_at >= $1 AND listened_at <= $2
             GROUP BY day_of_week, hour_of_day
             ORDER BY day_of_week ASC, hour_of_day ASC`,
            [win.start, win.end],
          ),
        ]);

      return {
        range: win,
        streams_over_time: streamsSeries.rows.map((r) => ({
          bucket: r.bucket,
          streams: Number(r.streams || 0),
          duration_seconds: Number(r.duration_seconds || 0),
          active_users: Number(r.active_users || 0),
          sessions: Number(r.sessions || 0),
          completions: Number(r.completions || 0),
          skips: Number(r.skips || 0),
        })),
        registrations_over_time: usersSeries.rows.map((r) => ({
          bucket: r.bucket,
          registrations: Number(r.registrations || 0),
        })),
        uploads_over_time: uploadsSeries.rows.map((r) => ({
          bucket: r.bucket,
          uploads: Number(r.uploads || 0),
        })),
        playlists_over_time: playlistsSeries.rows.map((r) => ({
          bucket: r.bucket,
          playlists_created: Number(r.playlists_created || 0),
        })),
        activity_heatmap: heatmapRes.rows.map((r) => ({
          day_of_week: Number(r.day_of_week),
          hour_of_day: Number(r.hour_of_day),
          streams: Number(r.streams || 0),
          duration_seconds: Number(r.duration_seconds || 0),
        })),
      };
    });
  }

  /**
   * GET /admin/analytics/genres
   */
  async getGenresAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `genres:${win.preset}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const res = await query(
        `SELECT
           COALESCE(NULLIF(TRIM(t.genre), ''), NULLIF(TRIM(a.genre), ''), 'Uncategorized') AS genre_name,
           COUNT(DISTINCT t.id)::int AS track_count,
           COUNT(le.id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS streams,
           COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND le.user_id IS NOT NULL)::int AS unique_listeners,
           COALESCE(SUM(le.listen_duration) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2), 0)::bigint AS duration_seconds
         FROM tracks t
         LEFT JOIN artists a ON a.id = t.artist_id
         LEFT JOIN listening_events le ON le.track_id = t.id
         WHERE COALESCE(t.status, 'published') != 'removed'
         GROUP BY 1
         ORDER BY streams DESC, track_count DESC
         LIMIT 20`,
        [win.start, win.end],
      );

      const totalStreams = res.rows.reduce((acc, r) => acc + Number(r.streams || 0), 0);
      return {
        range: win,
        total_streams: totalStreams,
        genres: res.rows.map((r) => {
          const streams = Number(r.streams || 0);
          return {
            genre: r.genre_name,
            track_count: Number(r.track_count || 0),
            streams,
            share_percent:
              totalStreams > 0 ? Number(((streams / totalStreams) * 100).toFixed(1)) : 0,
            unique_listeners: Number(r.unique_listeners || 0),
            duration_seconds: Number(r.duration_seconds || 0),
          };
        }),
      };
    });
  }

  /**
   * GET /admin/analytics/listeners
   * DAU, WAU, MAU, returning listeners, avg time/sessions per user, most active users, retention cohorts.
   */
  async getListenersAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `listeners:${win.preset}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const [activeRes, periodStatsRes, topUsersRes, retentionRes] = await Promise.all([
        query(
          `SELECT
             COUNT(DISTINCT user_id) FILTER (WHERE listened_at >= now() - interval '1 day' AND user_id IS NOT NULL)::int AS dau,
             COUNT(DISTINCT user_id) FILTER (WHERE listened_at >= now() - interval '7 days' AND user_id IS NOT NULL)::int AS wau,
             COUNT(DISTINCT user_id) FILTER (WHERE listened_at >= now() - interval '30 days' AND user_id IS NOT NULL)::int AS mau
           FROM listening_events`,
        ),
        query(
          `WITH period_listeners AS (
             SELECT
               user_id,
               COUNT(*) FILTER (WHERE COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS streams,
               COUNT(DISTINCT COALESCE(session_id, id::text))::int AS sessions,
               COALESCE(SUM(listen_duration), 0)::bigint AS duration_seconds
             FROM listening_events
             WHERE listened_at >= $1 AND listened_at <= $2 AND user_id IS NOT NULL
             GROUP BY user_id
           ),
           returning_users AS (
             SELECT COUNT(DISTINCT pl.user_id)::int AS count
             FROM period_listeners pl
             WHERE EXISTS (
               SELECT 1 FROM listening_events prev
               WHERE prev.user_id = pl.user_id AND prev.listened_at < $1
             )
           )
           SELECT
             (SELECT COUNT(*)::int FROM users WHERE created_at >= $1 AND created_at <= $2) AS new_registrations,
             (SELECT COUNT(*)::int FROM period_listeners) AS active_listeners,
             (SELECT count FROM returning_users) AS returning_listeners,
             COALESCE((SELECT AVG(duration_seconds) FROM period_listeners), 0)::numeric(12,1) AS avg_listening_seconds_per_user,
             COALESCE((SELECT AVG(sessions) FROM period_listeners), 0)::numeric(12,2) AS avg_sessions_per_user`,
          [win.start, win.end],
        ),
        query(
          `SELECT
             u.id,
             u.username,
             u.role,
             COUNT(le.id) FILTER (WHERE COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS streams,
             COUNT(DISTINCT COALESCE(le.session_id, le.id::text))::int AS sessions,
             COALESCE(SUM(le.listen_duration), 0)::bigint AS duration_seconds,
             MAX(le.listened_at) AS last_active_at
           FROM listening_events le
           INNER JOIN users u ON u.id = le.user_id
           WHERE le.listened_at >= $1 AND le.listened_at <= $2
           GROUP BY u.id, u.username, u.role
           ORDER BY duration_seconds DESC, streams DESC
           LIMIT 15`,
          [win.start, win.end],
        ),
        query(
          `WITH cohorts AS (
             SELECT
               date_trunc('week', created_at) AS cohort_week,
               id AS user_id
             FROM users
             WHERE created_at >= now() - interval '8 weeks'
           )
           SELECT
             c.cohort_week,
             COUNT(DISTINCT c.user_id)::int AS cohort_size,
             COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= c.cohort_week + interval '7 days')::int AS retained_7d,
             COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= c.cohort_week + interval '28 days')::int AS retained_28d
           FROM cohorts c
           LEFT JOIN listening_events le ON le.user_id = c.user_id
           GROUP BY c.cohort_week
           ORDER BY c.cohort_week ASC`,
        ),
      ]);

      const a = activeRes.rows[0] || {};
      const p = periodStatsRes.rows[0] || {};
      const dau = Number(a.dau || 0);
      const mau = Number(a.mau || 0);

      return {
        range: win,
        dau,
        wau: Number(a.wau || 0),
        mau,
        stickiness_percent: mau > 0 ? Number(((dau / mau) * 100).toFixed(1)) : 0,
        new_registrations: Number(p.new_registrations || 0),
        active_listeners: Number(p.active_listeners || 0),
        returning_listeners: Number(p.returning_listeners || 0),
        avg_listening_seconds_per_user: Number(p.avg_listening_seconds_per_user || 0),
        avg_sessions_per_user: Number(p.avg_sessions_per_user || 0),
        most_active_users: topUsersRes.rows.map((r) => ({
          id: r.id,
          username: r.username,
          role: r.role,
          streams: Number(r.streams || 0),
          sessions: Number(r.sessions || 0),
          duration_seconds: Number(r.duration_seconds || 0),
          last_active_at: r.last_active_at,
        })),
        retention_cohorts: retentionRes.rows.map((r) => {
          const size = Number(r.cohort_size || 0);
          const r7 = Number(r.retained_7d || 0);
          const r28 = Number(r.retained_28d || 0);
          return {
            cohort_week: r.cohort_week,
            cohort_size: size,
            retained_7d: r7,
            retained_7d_percent: size > 0 ? Number(((r7 / size) * 100).toFixed(1)) : 0,
            retained_28d: r28,
            retained_28d_percent: size > 0 ? Number(((r28 / size) * 100).toFixed(1)) : 0,
          };
        }),
      };
    });
  }

  /**
   * GET /admin/tracks
   * Paginated, searchable, filterable, sortable track analytics + performance leaderboards.
   */
  async getTracksAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const { page, limit, offset } = parsePagination(params);

    const search = String(params.search || '').trim();
    const artistId = params.artistId && isUuid(params.artistId) ? params.artistId : null;
    const albumId = params.albumId && isUuid(params.albumId) ? params.albumId : null;
    const genre = String(params.genre || '').trim();
    const status = String(params.status || '').trim().toLowerCase();
    if (status && status !== 'all' && !VALID_TRACK_STATUSES.has(status)) {
      throw new BadRequestException(`Invalid track status "${status}"`);
    }

    const sortMap = {
      streams: 'period_streams',
      total_streams: 'total_streams',
      unique_listeners: 'unique_listeners',
      duration: 'total_listen_duration',
      completion_rate: 'completion_rate',
      skip_rate: 'skip_rate',
      likes: 'like_count',
      playlists: 'playlist_additions',
      created_at: 'created_at',
      title: 'title',
      trend: 'stream_delta',
    };
    const sortBy = sortMap[String(params.sortBy || 'total_streams')] || 'total_streams';
    const sortDir = String(params.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const whereClauses = ['1=1'];
    const values = [win.start, win.end, win.prevStart, win.prevEnd];

    if (search) {
      values.push(`%${search}%`);
      const idx = values.length;
      whereClauses.push(`(t.title ILIKE $${idx} OR a.name ILIKE $${idx} OR COALESCE(al.title, '') ILIKE $${idx})`);
    }
    if (artistId) {
      values.push(artistId);
      whereClauses.push(`t.artist_id = $${values.length}`);
    }
    if (albumId) {
      values.push(albumId);
      whereClauses.push(`t.album_id = $${values.length}`);
    }
    if (genre && genre !== 'all') {
      values.push(genre);
      whereClauses.push(`COALESCE(NULLIF(TRIM(t.genre), ''), NULLIF(TRIM(a.genre), ''), 'Uncategorized') = $${values.length}`);
    }
    if (status && status !== 'all') {
      values.push(status);
      whereClauses.push(`COALESCE(t.status, 'published') = $${values.length}`);
    }

    const whereSql = whereClauses.join(' AND ');

    const baseCte = `
      WITH track_metrics AS (
        SELECT
          t.id,
          t.title,
          t.artist_id,
          a.name AS artist_name,
          t.album_id,
          al.title AS album_title,
          COALESCE(NULLIF(TRIM(t.genre), ''), NULLIF(TRIM(a.genre), ''), 'Uncategorized') AS genre,
          al.release_date,
          t.cover_url,
          t.duration,
          t.is_premium_only,
          COALESCE(t.status, 'published') AS status,
          t.created_at,
          COALESCE(ts.play_count, 0)::bigint AS lifetime_streams,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS period_streams,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $3 AND le.listened_at < $4 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS prev_streams,
          COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND le.user_id IS NOT NULL)::int AS unique_listeners,
          COALESCE(SUM(le.listen_duration) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2), 0)::bigint AS total_listen_duration,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2)::int AS total_events,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND le.completed = TRUE)::int AS completed_events,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND le.skipped = TRUE)::int AS skipped_events,
          (SELECT COUNT(*)::int FROM user_likes_tracks ult WHERE ult.track_id = t.id) AS like_count,
          (SELECT COUNT(*)::int FROM playlist_tracks pt WHERE pt.track_id = t.id) AS playlist_additions
        FROM tracks t
        LEFT JOIN artists a ON a.id = t.artist_id
        LEFT JOIN albums al ON al.id = t.album_id
        LEFT JOIN track_stats ts ON ts.track_id = t.id
        LEFT JOIN listening_events le ON le.track_id = t.id
        WHERE ${whereSql}
        GROUP BY t.id, a.name, a.genre, al.title, al.release_date, ts.play_count
      ),
      enriched AS (
        SELECT
          *,
          GREATEST(lifetime_streams, period_streams)::bigint AS total_streams,
          CASE WHEN total_events > 0 THEN ROUND((total_listen_duration::numeric / total_events), 1) ELSE 0 END AS avg_listen_duration,
          CASE WHEN total_events > 0 THEN ROUND((completed_events::numeric / total_events) * 100, 1) ELSE 0 END AS completion_rate,
          CASE WHEN total_events > 0 THEN ROUND((skipped_events::numeric / total_events) * 100, 1) ELSE 0 END AS skip_rate,
          (period_streams - prev_streams)::int AS stream_delta
        FROM track_metrics
      )
    `;

    const countValues = [...values];
    const pageValues = [...values, limit, offset];

    const [countRes, itemsRes, rankingsRes] = await Promise.all([
      query(`${baseCte} SELECT COUNT(*)::int AS total FROM enriched`, countValues),
      query(
        `${baseCte}
         SELECT * FROM enriched
         ORDER BY ${sortBy} ${sortDir}, created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        pageValues,
      ),
      query(
        `${baseCte}
         SELECT
           id, title, artist_name, total_streams, period_streams, prev_streams,
           stream_delta, like_count, completion_rate, skip_rate
         FROM enriched
         ORDER BY total_streams DESC
         LIMIT 100`,
        countValues,
      ),
    ]);

    const pool = rankingsRes.rows;
    const total = Number(countRes.rows[0]?.total || 0);

    return {
      range: win,
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
      },
      items: itemsRes.rows.map((r) => ({
        id: r.id,
        title: r.title,
        artist_id: r.artist_id,
        artist_name: r.artist_name || 'Unknown Artist',
        album_id: r.album_id,
        album_title: r.album_title || null,
        genre: r.genre,
        release_date: r.release_date,
        cover_url: r.cover_url,
        duration: Number(r.duration || 0),
        is_premium_only: Boolean(r.is_premium_only),
        status: r.status,
        created_at: r.created_at,
        total_streams: Number(r.total_streams || 0),
        period_streams: Number(r.period_streams || 0),
        prev_streams: Number(r.prev_streams || 0),
        stream_delta: Number(r.stream_delta || 0),
        unique_listeners: Number(r.unique_listeners || 0),
        total_listen_duration: Number(r.total_listen_duration || 0),
        avg_listen_duration: Number(r.avg_listen_duration || 0),
        completion_rate: Number(r.completion_rate || 0),
        skip_rate: Number(r.skip_rate || 0),
        like_count: Number(r.like_count || 0),
        playlist_additions: Number(r.playlist_additions || 0),
      })),
      performance: {
        most_streamed: [...pool].sort((a, b) => Number(b.total_streams) - Number(a.total_streams)).slice(0, 5),
        least_streamed: [...pool].sort((a, b) => Number(a.total_streams) - Number(b.total_streams)).slice(0, 5),
        most_liked: [...pool].sort((a, b) => Number(b.like_count) - Number(a.like_count)).slice(0, 5),
        most_skipped: [...pool].sort((a, b) => Number(b.skip_rate) - Number(a.skip_rate)).slice(0, 5),
        highest_completion: [...pool].sort((a, b) => Number(b.completion_rate) - Number(a.completion_rate)).slice(0, 5),
        gaining_popularity: [...pool].filter((r) => Number(r.stream_delta) > 0).sort((a, b) => Number(b.stream_delta) - Number(a.stream_delta)).slice(0, 5),
        losing_popularity: [...pool].filter((r) => Number(r.stream_delta) < 0).sort((a, b) => Number(a.stream_delta) - Number(b.stream_delta)).slice(0, 5),
      },
    };
  }

  /**
   * GET /admin/tracks/:id/analytics
   */
  async getTrackDetailAnalytics(trackId, params = {}) {
    if (!isUuid(trackId)) {
      throw new NotFoundException(`Track "${trackId}" not found`);
    }
    const win = resolveDateRange(params);
    const trunc = win.granularity;

    const metaRes = await query(
      `SELECT
         t.*,
         a.name AS artist_name, a.avatar_url AS artist_avatar_url, a.genre AS artist_genre,
         al.title AS album_title, al.release_date,
         COALESCE(ts.play_count, 0)::bigint AS lifetime_streams,
         ts.last_played_at,
         (SELECT COUNT(*)::int FROM user_likes_tracks WHERE track_id = t.id) AS like_count,
         (SELECT COUNT(*)::int FROM playlist_tracks WHERE track_id = t.id) AS playlist_additions
       FROM tracks t
       LEFT JOIN artists a ON a.id = t.artist_id
       LEFT JOIN albums al ON al.id = t.album_id
       LEFT JOIN track_stats ts ON ts.track_id = t.id
       WHERE t.id = $1`,
      [trackId],
    );
    const track = metaRes.rows[0];
    if (!track) {
      throw new NotFoundException(`Track "${trackId}" not found`);
    }

    const [summaryRes, historyRes, distRes, likesRes, playlistsRes, recentRes] =
      await Promise.all([
        query(
          `SELECT
             COUNT(*) FILTER (WHERE COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS period_streams,
             COUNT(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL)::int AS unique_listeners,
             COALESCE(SUM(listen_duration), 0)::bigint AS total_listen_duration,
             COUNT(*)::int AS total_events,
             COUNT(*) FILTER (WHERE completed = TRUE)::int AS completed_events,
             COUNT(*) FILTER (WHERE skipped = TRUE)::int AS skipped_events
           FROM listening_events
           WHERE track_id = $1 AND listened_at >= $2 AND listened_at <= $3`,
          [trackId, win.start, win.end],
        ),
        query(
          `SELECT
             date_trunc('${trunc}', listened_at) AS bucket,
             COUNT(*) FILTER (WHERE COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS streams,
             COUNT(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL)::int AS unique_listeners,
             COALESCE(SUM(listen_duration), 0)::bigint AS duration_seconds
           FROM listening_events
           WHERE track_id = $1 AND listened_at >= $2 AND listened_at <= $3
           GROUP BY bucket
           ORDER BY bucket ASC`,
          [trackId, win.start, win.end],
        ),
        query(
          `SELECT
             CASE
               WHEN listen_duration < 30 THEN '0-29s'
               WHEN listen_duration < 60 THEN '30-59s'
               WHEN listen_duration < 120 THEN '1-2m'
               WHEN listen_duration < 240 THEN '2-4m'
               ELSE '4m+'
             END AS bucket_label,
             COUNT(*)::int AS count
           FROM listening_events
           WHERE track_id = $1 AND listened_at >= $2 AND listened_at <= $3
           GROUP BY bucket_label`,
          [trackId, win.start, win.end],
        ),
        query(
          `SELECT
             date_trunc('${trunc}', created_at) AS bucket,
             COUNT(*)::int AS likes
           FROM user_likes_tracks
           WHERE track_id = $1 AND created_at >= $2 AND created_at <= $3
           GROUP BY bucket
           ORDER BY bucket ASC`,
          [trackId, win.start, win.end],
        ),
        query(
          `SELECT
             p.id, p.name, p.is_public, u.username AS owner_name, pt.added_at
           FROM playlist_tracks pt
           INNER JOIN playlists p ON p.id = pt.playlist_id
           LEFT JOIN users u ON u.id = p.owner_id
           WHERE pt.track_id = $1 AND p.is_public = TRUE
           ORDER BY pt.added_at DESC
           LIMIT 20`,
          [trackId],
        ),
        query(
          `SELECT
             le.id, le.listened_at, le.listen_duration, le.event_type,
             le.completed, le.skipped,
             CASE WHEN le.user_id IS NULL THEN 'Anonymous' ELSE u.username END AS listener_label
           FROM listening_events le
           LEFT JOIN users u ON u.id = le.user_id
           WHERE le.track_id = $1
           ORDER BY le.listened_at DESC
           LIMIT 25`,
          [trackId],
        ),
      ]);

    const s = summaryRes.rows[0] || {};
    const totalEvents = Number(s.total_events || 0);
    const completedEvents = Number(s.completed_events || 0);
    const skippedEvents = Number(s.skipped_events || 0);

    return {
      range: win,
      track: {
        id: track.id,
        title: track.title,
        artist_id: track.artist_id,
        artist_name: track.artist_name || 'Unknown Artist',
        artist_avatar_url: track.artist_avatar_url,
        album_id: track.album_id,
        album_title: track.album_title,
        genre: track.genre || track.artist_genre || 'Uncategorized',
        release_date: track.release_date,
        cover_url: track.cover_url,
        duration: Number(track.duration || 0),
        is_premium_only: Boolean(track.is_premium_only),
        status: track.status || 'published',
        created_at: track.created_at,
        last_played_at: track.last_played_at,
      },
      summary: {
        lifetime_streams: Number(track.lifetime_streams || 0),
        period_streams: Number(s.period_streams || 0),
        unique_listeners: Number(s.unique_listeners || 0),
        total_listen_duration: Number(s.total_listen_duration || 0),
        avg_listen_duration:
          totalEvents > 0 ? Number((Number(s.total_listen_duration || 0) / totalEvents).toFixed(1)) : 0,
        completion_rate:
          totalEvents > 0 ? Number(((completedEvents / totalEvents) * 100).toFixed(1)) : 0,
        skip_rate:
          totalEvents > 0 ? Number(((skippedEvents / totalEvents) * 100).toFixed(1)) : 0,
        like_count: Number(track.like_count || 0),
        playlist_additions: Number(track.playlist_additions || 0),
      },
      stream_history: historyRes.rows.map((r) => ({
        bucket: r.bucket,
        streams: Number(r.streams || 0),
        unique_listeners: Number(r.unique_listeners || 0),
        duration_seconds: Number(r.duration_seconds || 0),
      })),
      duration_distribution: distRes.rows.map((r) => ({
        label: r.bucket_label,
        count: Number(r.count || 0),
      })),
      likes_over_time: likesRes.rows.map((r) => ({
        bucket: r.bucket,
        likes: Number(r.likes || 0),
      })),
      public_playlists: playlistsRes.rows,
      recent_activity: recentRes.rows.map((r) => ({
        id: r.id,
        listened_at: r.listened_at,
        listen_duration: Number(r.listen_duration || 0),
        event_type: r.event_type,
        completed: Boolean(r.completed),
        skipped: Boolean(r.skipped),
        listener_label: r.listener_label,
      })),
    };
  }

  /**
   * GET /admin/playlists
   */
  async getPlaylistsAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const { page, limit, offset } = parsePagination(params);

    const search = String(params.search || '').trim();
    const visibility = String(params.visibility || 'all').toLowerCase();
    const status = String(params.status || 'all').toLowerCase();
    if (status !== 'all' && !VALID_PLAYLIST_STATUSES.has(status)) {
      throw new BadRequestException(`Invalid playlist status "${status}"`);
    }

    const whereClauses = ['1=1'];
    const values = [win.start, win.end, win.prevStart, win.prevEnd];

    if (search) {
      values.push(`%${search}%`);
      const idx = values.length;
      whereClauses.push(`(p.name ILIKE $${idx} OR COALESCE(u.username, '') ILIKE $${idx})`);
    }
    if (visibility === 'public') {
      whereClauses.push('p.is_public = TRUE');
    } else if (visibility === 'private') {
      whereClauses.push('p.is_public = FALSE');
    }
    if (status !== 'all') {
      values.push(status);
      whereClauses.push(`COALESCE(p.status, 'active') = $${values.length}`);
    }

    const whereSql = whereClauses.join(' AND ');
    const sortMap = {
      streams: 'total_streams',
      tracks: 'track_count',
      listeners: 'unique_listeners',
      duration: 'total_listen_duration',
      updated_at: 'updated_at',
      created_at: 'created_at',
      name: 'name',
    };
    const sortBy = sortMap[String(params.sortBy || 'streams')] || 'total_streams';
    const sortDir = String(params.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const cte = `
      WITH pl_metrics AS (
        SELECT
          p.id,
          CASE WHEN p.is_public THEN p.name ELSE '[Private Playlist]' END AS display_name,
          p.name,
          p.owner_id,
          u.username AS creator_username,
          p.is_public,
          COALESCE(p.status, 'active') AS status,
          p.created_at,
          p.updated_at,
          (SELECT COUNT(*)::int FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS track_count,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS period_streams,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $3 AND le.listened_at < $4 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS prev_streams,
          COUNT(le.id) FILTER (WHERE COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS total_streams,
          COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND le.user_id IS NOT NULL)::int AS unique_listeners,
          COALESCE(SUM(le.listen_duration) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2), 0)::bigint AS total_listen_duration
        FROM playlists p
        LEFT JOIN users u ON u.id = p.owner_id
        LEFT JOIN listening_events le ON le.playlist_id = p.id
        WHERE ${whereSql}
        GROUP BY p.id, u.username
      )
    `;

    const [countRes, itemsRes, creatorsRes] = await Promise.all([
      query(`${cte} SELECT COUNT(*)::int AS total FROM pl_metrics`, values),
      query(
        `${cte}
         SELECT * FROM pl_metrics
         ORDER BY ${sortBy} ${sortDir}, updated_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
      query(
        `SELECT
           u.id, u.username,
           COUNT(p.id)::int AS playlist_count,
           COUNT(p.id) FILTER (WHERE p.is_public = TRUE)::int AS public_count
         FROM playlists p
         INNER JOIN users u ON u.id = p.owner_id
         GROUP BY u.id, u.username
         ORDER BY playlist_count DESC
         LIMIT 10`,
      ),
    ]);

    const total = Number(countRes.rows[0]?.total || 0);
    const mapped = itemsRes.rows.map((r) => ({
      id: r.id,
      name: r.is_public ? r.name : r.display_name,
      owner_id: r.owner_id,
      creator_username: r.creator_username || 'Unknown',
      is_public: Boolean(r.is_public),
      status: r.status,
      track_count: Number(r.track_count || 0),
      total_streams: Number(r.total_streams || 0),
      period_streams: Number(r.period_streams || 0),
      stream_delta: Number(r.period_streams || 0) - Number(r.prev_streams || 0),
      unique_listeners: Number(r.unique_listeners || 0),
      total_listen_duration: Number(r.total_listen_duration || 0),
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));

    return {
      range: win,
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
      },
      items: mapped,
      top_creators: creatorsRes.rows.map((r) => ({
        id: r.id,
        username: r.username,
        playlist_count: Number(r.playlist_count || 0),
        public_count: Number(r.public_count || 0),
      })),
    };
  }

  /**
   * GET /admin/playlists/:id/analytics
   * Respects private playlist visibility: non-owner admins receive aggregate metadata only for private playlists.
   */
  async getPlaylistDetailAnalytics(playlistId, actorUserId, params = {}) {
    if (!isUuid(playlistId)) {
      throw new NotFoundException(`Playlist "${playlistId}" not found`);
    }
    const win = resolveDateRange(params);
    const trunc = win.granularity;

    const plRes = await query(
      `SELECT p.*, u.username AS creator_username
       FROM playlists p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.id = $1`,
      [playlistId],
    );
    const pl = plRes.rows[0];
    if (!pl) {
      throw new NotFoundException(`Playlist "${playlistId}" not found`);
    }

    const canInspectTracks = Boolean(pl.is_public) || pl.owner_id === actorUserId;

    const [statsRes, historyRes, tracksRes] = await Promise.all([
      query(
        `SELECT
           COUNT(*) FILTER (WHERE COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS period_streams,
           COUNT(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL)::int AS unique_listeners,
           COALESCE(SUM(listen_duration), 0)::bigint AS total_listen_duration
         FROM listening_events
         WHERE playlist_id = $1 AND listened_at >= $2 AND listened_at <= $3`,
        [playlistId, win.start, win.end],
      ),
      query(
        `SELECT
           date_trunc('${trunc}', listened_at) AS bucket,
           COUNT(*) FILTER (WHERE COALESCE(is_qualified_stream, TRUE) = TRUE)::int AS streams,
           COUNT(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL)::int AS unique_listeners
         FROM listening_events
         WHERE playlist_id = $1 AND listened_at >= $2 AND listened_at <= $3
         GROUP BY bucket
         ORDER BY bucket ASC`,
        [playlistId, win.start, win.end],
      ),
      canInspectTracks
        ? query(
            `SELECT
               pt.position, pt.added_at,
               t.id, t.title, t.cover_url, t.duration,
               a.name AS artist_name,
               COALESCE(ts.play_count, 0)::bigint AS total_streams,
               COUNT(le.id) FILTER (WHERE le.playlist_id = $1 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS playlist_streams
             FROM playlist_tracks pt
             INNER JOIN tracks t ON t.id = pt.track_id
             LEFT JOIN artists a ON a.id = t.artist_id
             LEFT JOIN track_stats ts ON ts.track_id = t.id
             LEFT JOIN listening_events le ON le.track_id = t.id AND le.playlist_id = $1
             WHERE pt.playlist_id = $1
             GROUP BY pt.position, pt.added_at, t.id, a.name, ts.play_count
             ORDER BY pt.position ASC`,
            [playlistId],
          )
        : Promise.resolve({ rows: [] }),
    ]);

    const s = statsRes.rows[0] || {};
    return {
      range: win,
      privacy_restricted: !canInspectTracks,
      playlist: {
        id: pl.id,
        name: canInspectTracks ? pl.name : '[Private Playlist]',
        owner_id: pl.owner_id,
        creator_username: pl.creator_username || 'Unknown',
        is_public: Boolean(pl.is_public),
        status: pl.status || 'active',
        created_at: pl.created_at,
        updated_at: pl.updated_at,
      },
      summary: {
        period_streams: Number(s.period_streams || 0),
        unique_listeners: Number(s.unique_listeners || 0),
        total_listen_duration: Number(s.total_listen_duration || 0),
        track_count: tracksRes.rows.length,
      },
      engagement_over_time: historyRes.rows.map((r) => ({
        bucket: r.bucket,
        streams: Number(r.streams || 0),
        unique_listeners: Number(r.unique_listeners || 0),
      })),
      tracks: tracksRes.rows.map((r) => ({
        id: r.id,
        position: r.position,
        title: r.title,
        artist_name: r.artist_name || 'Unknown Artist',
        cover_url: r.cover_url,
        duration: Number(r.duration || 0),
        total_streams: Number(r.total_streams || 0),
        playlist_streams: Number(r.playlist_streams || 0),
        added_at: r.added_at,
      })),
    };
  }

  /**
   * GET /admin/artists/:id/analytics
   */
  async getArtistDetailAnalytics(artistId, params = {}) {
    if (!isUuid(artistId)) {
      throw new NotFoundException(`Artist "${artistId}" not found`);
    }
    const win = resolveDateRange(params);

    const artistRes = await query(
      `SELECT a.*,
         (SELECT COUNT(*)::int FROM user_follow_artists WHERE artist_id = a.id) AS followers_count,
         (SELECT COUNT(*)::int FROM tracks WHERE artist_id = a.id) AS total_tracks,
         (SELECT COUNT(*)::int FROM albums WHERE artist_id = a.id) AS total_albums
       FROM artists a
       WHERE a.id = $1`,
      [artistId],
    );
    const artist = artistRes.rows[0];
    if (!artist) {
      throw new NotFoundException(`Artist "${artistId}" not found`);
    }

    const [statsRes, monthlyRes, topTracksRes, topAlbumsRes] = await Promise.all([
      query(
        `SELECT
           COALESCE(SUM(ts.play_count), 0)::bigint AS lifetime_streams,
           (SELECT COUNT(*) FILTER (WHERE le.listened_at >= $2 AND le.listened_at <= $3 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int
            FROM listening_events le INNER JOIN tracks t2 ON t2.id = le.track_id WHERE t2.artist_id = $1) AS period_streams,
           (SELECT COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= $2 AND le.listened_at <= $3 AND le.user_id IS NOT NULL)::int
            FROM listening_events le INNER JOIN tracks t2 ON t2.id = le.track_id WHERE t2.artist_id = $1) AS unique_listeners,
           (SELECT COALESCE(SUM(le.listen_duration) FILTER (WHERE le.listened_at >= $2 AND le.listened_at <= $3), 0)::bigint
            FROM listening_events le INNER JOIN tracks t2 ON t2.id = le.track_id WHERE t2.artist_id = $1) AS total_listen_duration,
           (SELECT COUNT(*)::int FROM user_likes_tracks ult INNER JOIN tracks t2 ON t2.id = ult.track_id WHERE t2.artist_id = $1) AS total_likes,
           (SELECT COUNT(*)::int FROM playlist_tracks pt INNER JOIN tracks t2 ON t2.id = pt.track_id WHERE t2.artist_id = $1) AS playlist_additions
         FROM tracks t
         LEFT JOIN track_stats ts ON ts.track_id = t.id
         WHERE t.artist_id = $1`,
        [artistId, win.start, win.end],
      ),
      query(
        `SELECT
           date_trunc('month', le.listened_at) AS month,
           COUNT(DISTINCT le.user_id) FILTER (WHERE le.user_id IS NOT NULL)::int AS monthly_listeners,
           COUNT(*) FILTER (WHERE COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS streams
         FROM listening_events le
         INNER JOIN tracks t ON t.id = le.track_id
         WHERE t.artist_id = $1 AND le.listened_at >= now() - interval '12 months'
         GROUP BY month
         ORDER BY month ASC`,
        [artistId],
      ),
      query(
        `SELECT
           t.id, t.title, t.cover_url, t.duration,
           COALESCE(ts.play_count, 0)::bigint AS total_streams,
           (SELECT COUNT(*)::int FROM user_likes_tracks WHERE track_id = t.id) AS like_count
         FROM tracks t
         LEFT JOIN track_stats ts ON ts.track_id = t.id
         WHERE t.artist_id = $1
         ORDER BY total_streams DESC, like_count DESC
         LIMIT 10`,
        [artistId],
      ),
      query(
        `SELECT
           al.id, al.title, al.cover_url, al.release_date,
           COUNT(t.id)::int AS track_count,
           COALESCE(SUM(ts.play_count), 0)::bigint AS total_streams
         FROM albums al
         LEFT JOIN tracks t ON t.album_id = al.id
         LEFT JOIN track_stats ts ON ts.track_id = t.id
         WHERE al.artist_id = $1
         GROUP BY al.id
         ORDER BY total_streams DESC, al.release_date DESC NULLS LAST
         LIMIT 10`,
        [artistId],
      ),
    ]);

    const s = statsRes.rows[0] || {};
    return {
      range: win,
      artist: {
        id: artist.id,
        name: artist.name,
        avatar_url: artist.avatar_url,
        bio: artist.bio || null,
        genre: artist.genre || 'Uncategorized',
        is_verified: Boolean(artist.is_verified),
        followers_count: Number(artist.followers_count || 0),
        total_tracks: Number(artist.total_tracks || 0),
        total_albums: Number(artist.total_albums || 0),
      },
      summary: {
        lifetime_streams: Number(s.lifetime_streams || 0),
        period_streams: Number(s.period_streams || 0),
        unique_listeners: Number(s.unique_listeners || 0),
        total_listen_duration: Number(s.total_listen_duration || 0),
        total_likes: Number(s.total_likes || 0),
        playlist_additions: Number(s.playlist_additions || 0),
      },
      monthly_trends: monthlyRes.rows.map((r) => ({
        month: r.month,
        monthly_listeners: Number(r.monthly_listeners || 0),
        streams: Number(r.streams || 0),
      })),
      top_tracks: topTracksRes.rows.map((r) => ({
        id: r.id,
        title: r.title,
        cover_url: r.cover_url,
        duration: Number(r.duration || 0),
        total_streams: Number(r.total_streams || 0),
        like_count: Number(r.like_count || 0),
      })),
      top_albums: topAlbumsRes.rows.map((r) => ({
        id: r.id,
        title: r.title,
        cover_url: r.cover_url,
        release_date: r.release_date,
        track_count: Number(r.track_count || 0),
        total_streams: Number(r.total_streams || 0),
      })),
    };
  }

  /**
   * GET /admin/albums
   */
  async getAlbumsAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const { page, limit, offset } = parsePagination(params);
    const search = String(params.search || '').trim();
    const status = String(params.status || 'all').toLowerCase();
    if (status !== 'all' && !VALID_ALBUM_STATUSES.has(status)) {
      throw new BadRequestException(`Invalid album status "${status}"`);
    }

    const whereClauses = ['1=1'];
    const values = [win.start, win.end];
    if (search) {
      values.push(`%${search}%`);
      const idx = values.length;
      whereClauses.push(`(al.title ILIKE $${idx} OR a.name ILIKE $${idx})`);
    }
    if (status !== 'all') {
      values.push(status);
      whereClauses.push(`COALESCE(al.status, 'published') = $${values.length}`);
    }
    const whereSql = whereClauses.join(' AND ');

    const cte = `
      WITH album_metrics AS (
        SELECT
          al.id, al.title, al.artist_id, a.name AS artist_name,
          al.cover_url, al.release_date, COALESCE(al.status, 'published') AS status, al.created_at,
          COUNT(DISTINCT t.id)::int AS track_count,
          (SELECT COALESCE(SUM(ts2.play_count), 0)::bigint
           FROM tracks t2 LEFT JOIN track_stats ts2 ON ts2.track_id = t2.id
           WHERE t2.album_id = al.id) AS lifetime_streams,
          COUNT(le.id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS period_streams,
          COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= $1 AND le.listened_at <= $2 AND le.user_id IS NOT NULL)::int AS unique_listeners,
          (SELECT t2.title FROM tracks t2 LEFT JOIN track_stats ts2 ON ts2.track_id = t2.id
           WHERE t2.album_id = al.id ORDER BY COALESCE(ts2.play_count, 0) DESC LIMIT 1) AS top_track_title
        FROM albums al
        LEFT JOIN artists a ON a.id = al.artist_id
        LEFT JOIN tracks t ON t.album_id = al.id
        LEFT JOIN track_stats ts ON ts.track_id = t.id
        LEFT JOIN listening_events le ON le.track_id = t.id
        WHERE ${whereSql}
        GROUP BY al.id, a.name
      )
    `;

    const [countRes, itemsRes] = await Promise.all([
      query(`${cte} SELECT COUNT(*)::int AS total FROM album_metrics`, values),
      query(
        `${cte}
         SELECT * FROM album_metrics
         ORDER BY GREATEST(lifetime_streams, period_streams) DESC, created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
    ]);

    const total = Number(countRes.rows[0]?.total || 0);
    return {
      range: win,
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
      },
      items: itemsRes.rows.map((r) => {
        const trackCount = Number(r.track_count || 0);
        const totalStreams = Math.max(Number(r.lifetime_streams || 0), Number(r.period_streams || 0));
        return {
          id: r.id,
          title: r.title,
          artist_id: r.artist_id,
          artist_name: r.artist_name || 'Unknown Artist',
          cover_url: r.cover_url,
          release_date: r.release_date,
          status: r.status,
          track_count: trackCount,
          total_streams: totalStreams,
          period_streams: Number(r.period_streams || 0),
          unique_listeners: Number(r.unique_listeners || 0),
          avg_streams_per_track:
            trackCount > 0 ? Number((totalStreams / trackCount).toFixed(1)) : 0,
          top_track_title: r.top_track_title || null,
        };
      }),
    };
  }

  /**
   * GET /admin/albums/:id/analytics
   */
  async getAlbumDetailAnalytics(albumId, params = {}) {
    if (!isUuid(albumId)) {
      throw new NotFoundException(`Album "${albumId}" not found`);
    }
    const win = resolveDateRange(params);
    const trunc = win.granularity;

    const albumRes = await query(
      `SELECT al.*, a.name AS artist_name
       FROM albums al
       LEFT JOIN artists a ON a.id = al.artist_id
       WHERE al.id = $1`,
      [albumId],
    );
    const album = albumRes.rows[0];
    if (!album) {
      throw new NotFoundException(`Album "${albumId}" not found`);
    }

    const [tracksRes, historyRes] = await Promise.all([
      query(
        `SELECT
           t.id, t.title, t.track_number, t.duration,
           COALESCE(ts.play_count, 0)::bigint AS total_streams,
           COUNT(DISTINCT le.user_id) FILTER (WHERE le.listened_at >= $2 AND le.listened_at <= $3 AND le.user_id IS NOT NULL)::int AS unique_listeners
         FROM tracks t
         LEFT JOIN track_stats ts ON ts.track_id = t.id
         LEFT JOIN listening_events le ON le.track_id = t.id
         WHERE t.album_id = $1
         GROUP BY t.id, ts.play_count
         ORDER BY t.track_number ASC NULLS LAST, t.created_at ASC`,
        [albumId, win.start, win.end],
      ),
      query(
        `SELECT
           date_trunc('${trunc}', le.listened_at) AS bucket,
           COUNT(*) FILTER (WHERE COALESCE(le.is_qualified_stream, TRUE) = TRUE)::int AS streams,
           COUNT(DISTINCT le.user_id) FILTER (WHERE le.user_id IS NOT NULL)::int AS unique_listeners
         FROM listening_events le
         INNER JOIN tracks t ON t.id = le.track_id
         WHERE t.album_id = $1 AND le.listened_at >= $2 AND le.listened_at <= $3
         GROUP BY bucket
         ORDER BY bucket ASC`,
        [albumId, win.start, win.end],
      ),
    ]);

    const totalStreams = tracksRes.rows.reduce((acc, r) => acc + Number(r.total_streams || 0), 0);
    const trackCount = tracksRes.rows.length;

    return {
      range: win,
      album: {
        id: album.id,
        title: album.title,
        artist_id: album.artist_id,
        artist_name: album.artist_name || 'Unknown Artist',
        cover_url: album.cover_url,
        release_date: album.release_date,
        status: album.status || 'published',
      },
      summary: {
        track_count: trackCount,
        total_streams: totalStreams,
        avg_streams_per_track:
          trackCount > 0 ? Number((totalStreams / trackCount).toFixed(1)) : 0,
      },
      performance_over_time: historyRes.rows.map((r) => ({
        bucket: r.bucket,
        streams: Number(r.streams || 0),
        unique_listeners: Number(r.unique_listeners || 0),
      })),
      tracks: tracksRes.rows.map((r) => ({
        id: r.id,
        title: r.title,
        track_number: r.track_number,
        duration: Number(r.duration || 0),
        total_streams: Number(r.total_streams || 0),
        unique_listeners: Number(r.unique_listeners || 0),
      })),
    };
  }

  /**
   * Content management mutations (all audited + cache invalidated)
   */
  async updateTrackMetadata(id, body = {}, actor, ip) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Track "${id}" not found`);
    }
    const { title, genre, status, is_premium_only, isPremiumOnly } = body;
    if (status !== undefined && !VALID_TRACK_STATUSES.has(String(status))) {
      throw new BadRequestException(`Invalid status "${status}"`);
    }
    const prem =
      is_premium_only !== undefined
        ? Boolean(is_premium_only)
        : isPremiumOnly !== undefined
          ? Boolean(isPremiumOnly)
          : null;

    const res = await query(
      `UPDATE tracks
       SET title = COALESCE($2, title),
           genre = COALESCE($3, genre),
           status = COALESCE($4, status),
           is_premium_only = COALESCE($5::boolean, is_premium_only),
           updated_at = now()
       WHERE id = $1
       RETURNING id, title, genre, status, is_premium_only, updated_at`,
      [id, title ?? null, genre ?? null, status ?? null, prem],
    );
    if (!res.rows[0]) {
      throw new NotFoundException(`Track "${id}" not found`);
    }
    this.invalidateCache();
    await this.recordAuditLog({
      actorId: actor?.userId,
      actorRole: actor?.role,
      action: 'track_updated',
      targetType: 'track',
      targetId: id,
      details: { title, genre, status, is_premium_only: prem },
      ipAddress: ip,
    });
    return res.rows[0];
  }

  async updatePlaylistAdmin(id, body = {}, actor, ip) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist "${id}" not found`);
    }
    const { status, is_public, isPublic } = body;
    if (status !== undefined && !VALID_PLAYLIST_STATUSES.has(String(status))) {
      throw new BadRequestException(`Invalid playlist status "${status}"`);
    }
    const pub =
      is_public !== undefined
        ? Boolean(is_public)
        : isPublic !== undefined
          ? Boolean(isPublic)
          : null;

    const res = await query(
      `UPDATE playlists
       SET status = COALESCE($2, status),
           is_public = COALESCE($3::boolean, is_public),
           updated_at = now()
       WHERE id = $1
       RETURNING id, is_public, status, updated_at`,
      [id, status ?? null, pub],
    );
    if (!res.rows[0]) {
      throw new NotFoundException(`Playlist "${id}" not found`);
    }
    this.invalidateCache();
    await this.recordAuditLog({
      actorId: actor?.userId,
      actorRole: actor?.role,
      action: 'playlist_moderated',
      targetType: 'playlist',
      targetId: id,
      details: { status, is_public: pub },
      ipAddress: ip,
    });
    return res.rows[0];
  }

  async removePlaylistAdmin(id, actor, ip) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist "${id}" not found`);
    }
    const res = await query(
      `UPDATE playlists SET status = 'removed', is_public = FALSE, updated_at = now()
       WHERE id = $1 RETURNING id, status`,
      [id],
    );
    if (!res.rows[0]) {
      throw new NotFoundException(`Playlist "${id}" not found`);
    }
    this.invalidateCache();
    await this.recordAuditLog({
      actorId: actor?.userId,
      actorRole: actor?.role,
      action: 'playlist_removed',
      targetType: 'playlist',
      targetId: id,
      ipAddress: ip,
    });
    return { success: true, id, status: 'removed' };
  }

  async updateAlbumAdmin(id, body = {}, actor, ip) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Album "${id}" not found`);
    }
    const { title, status } = body;
    if (status !== undefined && !VALID_ALBUM_STATUSES.has(String(status))) {
      throw new BadRequestException(`Invalid album status "${status}"`);
    }
    const res = await query(
      `UPDATE albums
       SET title = COALESCE($2, title),
           status = COALESCE($3, status),
           updated_at = now()
       WHERE id = $1
       RETURNING id, title, status, updated_at`,
      [id, title ?? null, status ?? null],
    );
    if (!res.rows[0]) {
      throw new NotFoundException(`Album "${id}" not found`);
    }
    this.invalidateCache();
    await this.recordAuditLog({
      actorId: actor?.userId,
      actorRole: actor?.role,
      action: 'album_updated',
      targetType: 'album',
      targetId: id,
      details: { title, status },
      ipAddress: ip,
    });
    return res.rows[0];
  }

  async getAuditLogs(params = {}) {
    await this._ensureSchemaReady();
    const { page, limit, offset } = parsePagination(params);
    const action = String(params.action || '').trim();
    const targetType = String(params.targetType || '').trim();

    const whereClauses = ['1=1'];
    const values = [];
    if (action) {
      values.push(action);
      whereClauses.push(`l.action = $${values.length}`);
    }
    if (targetType) {
      values.push(targetType);
      whereClauses.push(`l.target_type = $${values.length}`);
    }
    const whereSql = whereClauses.join(' AND ');

    const [countRes, itemsRes] = await Promise.all([
      query(`SELECT COUNT(*)::int AS total FROM admin_audit_logs l WHERE ${whereSql}`, values),
      query(
        `SELECT
           l.id, l.actor_id, u.username AS actor_username, l.actor_role,
           l.action, l.target_type, l.target_id, l.details_json, l.ip_address, l.created_at
         FROM admin_audit_logs l
         LEFT JOIN users u ON u.id = l.actor_id
         WHERE ${whereSql}
         ORDER BY l.created_at DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
    ]);

    const total = Number(countRes.rows[0]?.total || 0);
    return {
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
      },
      items: itemsRes.rows,
    };
  }
}
