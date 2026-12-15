import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { Op, isUuid } from '../database/orm';
import {
  User,
  Artist,
  Track,
  TrackStat,
  Playlist,
  PlaylistTrack,
  UserLikesTrack,
  UserFollowArtist,
  ListeningEvent,
  AdminAuditLog,
  DatabaseBackup,
} from '../database/models';
import { ensureAnalyticsSchema } from '../database/analytics-schema';
import { METRIC_RULES } from '../track/playback-analytics.service';

const CACHE_TTL_MS = 30_000;
const analyticsCache = new Map();
let schemaReadyPromise = null;

const VALID_PRESETS = new Set(['today', '7d', '30d', '90d', '12m', 'custom']);
const VALID_GRANULARITIES = new Set(['day', 'week', 'month']);
const VALID_TRACK_STATUSES = new Set(['published', 'hidden', 'removed']);
const VALID_PLAYLIST_STATUSES = new Set(['active', 'reported', 'hidden', 'removed']);

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

function truncateDateUtc(dateValue, granularity) {
  const d = new Date(dateValue);
  if (granularity === 'month') {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
  }
  if (granularity === 'week') {
    const day = d.getUTCDay();
    const diffToMonday = (day + 6) % 7;
    return new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMonday),
    ).toISOString();
  }
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
}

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
    end = /^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())
      ? new Date(`${String(endDate).trim()}T23:59:59.999Z`)
      : new Date(endDate);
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
  const rawPct = ((cur - prev) / prev) * 100;
  const pct = Number(Math.min(999, Math.max(-100, rawPct)).toFixed(1));
  return {
    value: cur,
    previous: prev,
    change_percent: pct,
    trend: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
  };
}

export function computeCumulativeDelta(totalAtEnd, addedInPeriod) {
  const total = Math.max(0, Number(totalAtEnd || 0));
  const added = Math.max(0, Number(addedInPeriod || 0));
  const beforePeriod = Math.max(0, total - added);
  const delta = computeDelta(total, beforePeriod);
  return {
    total,
    value: added,
    previous: beforePeriod,
    change_percent: delta.change_percent,
    trend: delta.trend,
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
      await AdminAuditLog.create({
        actor_id: isUuid(actorId) ? actorId : null,
        actor_role: actorRole,
        action,
        target_type: targetType,
        target_id: targetId ? String(targetId) : null,
        details_json: details || {},
        ip_address: ipAddress || null,
      });
    } catch {
      // Never block an admin operation if audit table is unavailable in minimal test schemas
    }
  }

  async getOverview(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `overview:${win.preset}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const startDate = new Date(win.start);
      const endDate = new Date(win.end);
      const prevStartDate = new Date(win.prevStart);
      const prevEndDate = new Date(win.prevEnd);

      const nonRemovedTrackWhere = {
        [Op.or]: [{ status: null }, { status: { [Op.ne]: 'removed' } }],
      };
      const nonRemovedPlaylistWhere = {
        [Op.or]: [{ status: null }, { status: { [Op.ne]: 'removed' } }],
      };

      const [
        totalUsers,
        totalTracks,
        totalArtists,
        totalPlaylists,
        tracksStorageBytes,
        lifetimeStreams,
        backupsStorageBytes,
        usersCur,
        usersPrev,
        tracksCur,
        tracksPrev,
        artistsCur,
        artistsPrev,
        playlistsCur,
        playlistsPrev,
        listeningRows,
      ] = await Promise.all([
        User.count(),
        Track.count({ where: nonRemovedTrackWhere }),
        Artist.count(),
        Playlist.count({ where: nonRemovedPlaylistWhere }),
        Track.sum('file_size_bytes'),
        TrackStat.sum('play_count'),
        DatabaseBackup.sum('file_size', {
          where: { status: { [Op.in]: ['Completed', 'Verified'] } },
        }).catch(() => 0),
        User.count({ where: { created_at: { [Op.gte]: startDate, [Op.lte]: endDate } } }),
        User.count({ where: { created_at: { [Op.gte]: prevStartDate, [Op.lt]: prevEndDate } } }),
        Track.count({
          where: {
            ...nonRemovedTrackWhere,
            created_at: { [Op.gte]: startDate, [Op.lte]: endDate },
          },
        }),
        Track.count({
          where: {
            ...nonRemovedTrackWhere,
            created_at: { [Op.gte]: prevStartDate, [Op.lt]: prevEndDate },
          },
        }),
        Artist.count({ where: { created_at: { [Op.gte]: startDate, [Op.lte]: endDate } } }),
        Artist.count({ where: { created_at: { [Op.gte]: prevStartDate, [Op.lt]: prevEndDate } } }),
        Playlist.count({
          where: {
            ...nonRemovedPlaylistWhere,
            created_at: { [Op.gte]: startDate, [Op.lte]: endDate },
          },
        }),
        Playlist.count({
          where: {
            ...nonRemovedPlaylistWhere,
            created_at: { [Op.gte]: prevStartDate, [Op.lt]: prevEndDate },
          },
        }),
        ListeningEvent.findAll({
          where: { listened_at: { [Op.gte]: prevStartDate, [Op.lte]: endDate } },
          attributes: ['id', 'user_id', 'session_id', 'is_qualified_stream', 'listen_duration', 'listened_at'],
        }),
      ]);

      const activeUsersCur = new Set();
      const activeUsersPrev = new Set();
      const sessionsCur = new Set();
      const sessionsPrev = new Set();
      let streamsCur = 0;
      let streamsPrev = 0;
      let durationCur = 0;
      let durationPrev = 0;

      for (const ev of listeningRows) {
        const ts = new Date(ev.listened_at);
        const sessionKey = ev.session_id || String(ev.id);
        const qualified = ev.is_qualified_stream !== false;
        const dur = Number(ev.listen_duration || 0);
        if (ts >= startDate && ts <= endDate) {
          if (ev.user_id) activeUsersCur.add(ev.user_id);
          sessionsCur.add(sessionKey);
          if (qualified) streamsCur += 1;
          durationCur += dur;
        } else if (ts >= prevStartDate && ts < prevEndDate) {
          if (ev.user_id) activeUsersPrev.add(ev.user_id);
          sessionsPrev.add(sessionKey);
          if (qualified) streamsPrev += 1;
          durationPrev += dur;
        }
      }

      const tracksBytes = Number(tracksStorageBytes || 0);
      const backupsBytes = Number(backupsStorageBytes || 0);

      return {
        range: win,
        kpis: {
          total_users: {
            ...computeDelta(usersCur, usersPrev),
            total: Number(totalUsers || 0),
          },
          active_users: computeDelta(activeUsersCur.size, activeUsersPrev.size),
          total_tracks: {
            ...computeDelta(tracksCur, tracksPrev),
            total: Number(totalTracks || 0),
          },
          total_artists: {
            ...computeDelta(artistsCur, artistsPrev),
            total: Number(totalArtists || 0),
          },
          total_playlists: {
            ...computeDelta(playlistsCur, playlistsPrev),
            total: Number(totalPlaylists || 0),
          },
          listening_sessions: computeDelta(sessionsCur.size, sessionsPrev.size),
          total_streams: {
            lifetime: Number(lifetimeStreams || 0),
            ...computeDelta(streamsCur, streamsPrev),
          },
          listening_duration_seconds: computeDelta(durationCur, durationPrev),
          storage_usage_bytes: {
            value: tracksBytes + backupsBytes,
            tracks_bytes: tracksBytes,
            backups_bytes: backupsBytes,
          },
        },
        metric_definitions: METRIC_RULES,
      };
    });
  }

  async getStreamsAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `streams:${win.preset}:${win.granularity}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const startDate = new Date(win.start);
      const endDate = new Date(win.end);
      const trunc = win.granularity;

      const [events, users, tracks, playlists] = await Promise.all([
        ListeningEvent.findAll({
          where: { listened_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
          attributes: [
            'id',
            'user_id',
            'session_id',
            'is_qualified_stream',
            'listen_duration',
            'completed',
            'skipped',
            'listened_at',
          ],
        }),
        User.findAll({
          where: { created_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
          attributes: ['created_at'],
        }),
        Track.findAll({
          where: { created_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
          attributes: ['created_at'],
        }),
        Playlist.findAll({
          where: { created_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
          attributes: ['created_at'],
        }),
      ]);

      const streamBuckets = new Map();
      const heatmapMap = new Map();

      for (const ev of events) {
        const bucket = truncateDateUtc(ev.listened_at, trunc);
        if (!streamBuckets.has(bucket)) {
          streamBuckets.set(bucket, {
            bucket,
            streams: 0,
            duration_seconds: 0,
            users: new Set(),
            sessions: new Set(),
            completions: 0,
            skips: 0,
          });
        }
        const entry = streamBuckets.get(bucket);
        const qualified = ev.is_qualified_stream !== false;
        const dur = Number(ev.listen_duration || 0);
        if (qualified) entry.streams += 1;
        entry.duration_seconds += dur;
        if (ev.user_id) entry.users.add(ev.user_id);
        entry.sessions.add(ev.session_id || String(ev.id));
        if (ev.completed) entry.completions += 1;
        if (ev.skipped) entry.skips += 1;

        const dt = new Date(ev.listened_at);
        const dow = dt.getUTCDay();
        const hour = dt.getUTCHours();
        const hKey = `${dow}:${hour}`;
        if (!heatmapMap.has(hKey)) {
          heatmapMap.set(hKey, { day_of_week: dow, hour_of_day: hour, streams: 0, duration_seconds: 0 });
        }
        const h = heatmapMap.get(hKey);
        if (qualified) h.streams += 1;
        h.duration_seconds += dur;
      }

      const bucketCount = (rows, fieldName) => {
        const map = new Map();
        for (const r of rows) {
          const b = truncateDateUtc(r.created_at, trunc);
          map.set(b, (map.get(b) || 0) + 1);
        }
        return Array.from(map.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([bucket, count]) => ({ bucket, [fieldName]: count }));
      };

      return {
        range: win,
        streams_over_time: Array.from(streamBuckets.values())
          .sort((a, b) => a.bucket.localeCompare(b.bucket))
          .map((e) => ({
            bucket: e.bucket,
            streams: e.streams,
            duration_seconds: e.duration_seconds,
            active_users: e.users.size,
            sessions: e.sessions.size,
            completions: e.completions,
            skips: e.skips,
          })),
        registrations_over_time: bucketCount(users, 'registrations'),
        uploads_over_time: bucketCount(tracks, 'uploads'),
        playlists_over_time: bucketCount(playlists, 'playlists_created'),
        activity_heatmap: Array.from(heatmapMap.values()).sort(
          (a, b) => a.day_of_week - b.day_of_week || a.hour_of_day - b.hour_of_day,
        ),
      };
    });
  }

  async getGenresAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `genres:${win.preset}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const startDate = new Date(win.start);
      const endDate = new Date(win.end);

      const [tracks, events] = await Promise.all([
        Track.findAll({
          where: { [Op.or]: [{ status: null }, { status: { [Op.ne]: 'removed' } }] },
          attributes: ['id', 'genre'],
          include: [{ model: Artist, as: 'artist', attributes: ['genre'] }],
        }),
        ListeningEvent.findAll({
          where: { listened_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
          attributes: ['track_id', 'user_id', 'is_qualified_stream', 'listen_duration'],
        }),
      ]);

      const trackGenreMap = new Map();
      const genreStats = new Map();
      const ensureGenre = (name) => {
        if (!genreStats.has(name)) {
          genreStats.set(name, {
            genre: name,
            trackIds: new Set(),
            streams: 0,
            listeners: new Set(),
            duration_seconds: 0,
          });
        }
        return genreStats.get(name);
      };

      for (const t of tracks) {
        const plain = toPlain(t);
        const name =
          String(plain.genre || '').trim() ||
          String(plain.artist?.genre || '').trim() ||
          'Uncategorized';
        trackGenreMap.set(plain.id, name);
        ensureGenre(name).trackIds.add(plain.id);
      }

      for (const ev of events) {
        const gName = trackGenreMap.get(ev.track_id);
        if (!gName) continue;
        const g = ensureGenre(gName);
        if (ev.is_qualified_stream !== false) g.streams += 1;
        if (ev.user_id) g.listeners.add(ev.user_id);
        g.duration_seconds += Number(ev.listen_duration || 0);
      }

      const sorted = Array.from(genreStats.values())
        .sort((a, b) => b.streams - a.streams || b.trackIds.size - a.trackIds.size)
        .slice(0, 20);

      const totalStreams = sorted.reduce((acc, g) => acc + g.streams, 0);
      return {
        range: win,
        total_streams: totalStreams,
        genres: sorted.map((g) => ({
          genre: g.genre,
          track_count: g.trackIds.size,
          streams: g.streams,
          share_percent:
            totalStreams > 0 ? Number(((g.streams / totalStreams) * 100).toFixed(1)) : 0,
          unique_listeners: g.listeners.size,
          duration_seconds: g.duration_seconds,
        })),
      };
    });
  }

  async getListenersAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const cacheKey = `listeners:${win.preset}:${win.start}:${win.end}`;
    return this._cached(cacheKey, async () => {
      const now = Date.now();
      const d1 = new Date(now - 24 * 60 * 60 * 1000);
      const d7 = new Date(now - 7 * 24 * 60 * 60 * 1000);
      const d30 = new Date(now - 30 * 24 * 60 * 60 * 1000);
      const eightWeeksAgo = new Date(now - 56 * 24 * 60 * 60 * 1000);
      const startDate = new Date(win.start);
      const endDate = new Date(win.end);

      const [
        recent30dEvents,
        periodEvents,
        newRegistrations,
        cohortUsers,
      ] = await Promise.all([
        ListeningEvent.findAll({
          where: { listened_at: { [Op.gte]: d30 }, user_id: { [Op.ne]: null } },
          attributes: ['user_id', 'listened_at'],
        }),
        ListeningEvent.findAll({
          where: {
            listened_at: { [Op.gte]: startDate, [Op.lte]: endDate },
            user_id: { [Op.ne]: null },
          },
          include: [{ model: User, as: 'user', attributes: ['id', 'username', 'role'] }],
          attributes: ['id', 'user_id', 'session_id', 'is_qualified_stream', 'listen_duration', 'listened_at'],
        }),
        User.count({ where: { created_at: { [Op.gte]: startDate, [Op.lte]: endDate } } }),
        User.findAll({
          where: { created_at: { [Op.gte]: eightWeeksAgo } },
          attributes: ['id', 'created_at'],
        }),
      ]);

      const dauSet = new Set();
      const wauSet = new Set();
      const mauSet = new Set();
      for (const ev of recent30dEvents) {
        const ts = new Date(ev.listened_at);
        mauSet.add(ev.user_id);
        if (ts >= d7) wauSet.add(ev.user_id);
        if (ts >= d1) dauSet.add(ev.user_id);
      }

      const byUser = new Map();
      for (const m of periodEvents) {
        const ev = toPlain(m);
        if (!byUser.has(ev.user_id)) {
          byUser.set(ev.user_id, {
            id: ev.user_id,
            username: ev.user?.username || 'Unknown',
            role: ev.user?.role || 'listener',
            streams: 0,
            sessions: new Set(),
            duration_seconds: 0,
            last_active_at: ev.listened_at,
          });
        }
        const u = byUser.get(ev.user_id);
        if (ev.is_qualified_stream !== false) u.streams += 1;
        u.sessions.add(ev.session_id || String(ev.id));
        u.duration_seconds += Number(ev.listen_duration || 0);
        if (new Date(ev.listened_at) > new Date(u.last_active_at)) {
          u.last_active_at = ev.listened_at;
        }
      }

      const periodUserIds = Array.from(byUser.keys());
      const priorEvents = periodUserIds.length
        ? await ListeningEvent.findAll({
            where: {
              user_id: { [Op.in]: periodUserIds },
              listened_at: { [Op.lt]: startDate },
            },
            attributes: ['user_id'],
          })
        : [];
      const returningSet = new Set(priorEvents.map((e) => e.user_id));

      const activeListeners = byUser.size;
      const totalDur = Array.from(byUser.values()).reduce((s, u) => s + u.duration_seconds, 0);
      const totalSess = Array.from(byUser.values()).reduce((s, u) => s + u.sessions.size, 0);

      const cohortUserIds = cohortUsers.map((u) => u.id);
      const cohortEvents = cohortUserIds.length
        ? await ListeningEvent.findAll({
            where: { user_id: { [Op.in]: cohortUserIds } },
            attributes: ['user_id', 'listened_at'],
          })
        : [];

      const eventsByCohortUser = new Map();
      for (const ev of cohortEvents) {
        if (!eventsByCohortUser.has(ev.user_id)) eventsByCohortUser.set(ev.user_id, []);
        eventsByCohortUser.get(ev.user_id).push(new Date(ev.listened_at).getTime());
      }

      const cohortMap = new Map();
      for (const u of cohortUsers) {
        const weekKey = truncateDateUtc(u.created_at, 'week');
        const weekMs = new Date(weekKey).getTime();
        if (!cohortMap.has(weekKey)) {
          cohortMap.set(weekKey, { cohort_week: weekKey, size: 0, r7: 0, r28: 0 });
        }
        const c = cohortMap.get(weekKey);
        c.size += 1;
        const times = eventsByCohortUser.get(u.id) || [];
        if (times.some((t) => t >= weekMs + 7 * 86400_000)) c.r7 += 1;
        if (times.some((t) => t >= weekMs + 28 * 86400_000)) c.r28 += 1;
      }

      const dau = dauSet.size;
      const mau = mauSet.size;

      return {
        range: win,
        dau,
        wau: wauSet.size,
        mau,
        stickiness_percent: mau > 0 ? Number(((dau / mau) * 100).toFixed(1)) : 0,
        new_registrations: Number(newRegistrations || 0),
        active_listeners: activeListeners,
        returning_listeners: returningSet.size,
        avg_listening_seconds_per_user:
          activeListeners > 0 ? Number((totalDur / activeListeners).toFixed(1)) : 0,
        avg_sessions_per_user:
          activeListeners > 0 ? Number((totalSess / activeListeners).toFixed(2)) : 0,
        most_active_users: Array.from(byUser.values())
          .sort((a, b) => b.duration_seconds - a.duration_seconds || b.streams - a.streams)
          .slice(0, 15)
          .map((u) => ({
            id: u.id,
            username: u.username,
            role: u.role,
            streams: u.streams,
            sessions: u.sessions.size,
            duration_seconds: u.duration_seconds,
            last_active_at: u.last_active_at,
          })),
        retention_cohorts: Array.from(cohortMap.values())
          .sort((a, b) => a.cohort_week.localeCompare(b.cohort_week))
          .map((c) => ({
            cohort_week: c.cohort_week,
            cohort_size: c.size,
            retained_7d: c.r7,
            retained_7d_percent: c.size > 0 ? Number(((c.r7 / c.size) * 100).toFixed(1)) : 0,
            retained_28d: c.r28,
            retained_28d_percent: c.size > 0 ? Number(((c.r28 / c.size) * 100).toFixed(1)) : 0,
          })),
      };
    });
  }

  async getTracksAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const { page, limit, offset } = parsePagination(params);

    const search = String(params.search || '').trim().toLowerCase();
    const artistId = params.artistId && isUuid(params.artistId) ? params.artistId : null;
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
    const sortDir = String(params.sortDir || 'desc').toLowerCase() === 'asc' ? 1 : -1;

    const where = {};
    if (artistId) where.artist_id = artistId;

    const tracksModels = await Track.findAll({
      where,
      include: [
        { model: Artist, as: 'artist', attributes: ['name', 'genre'] },
        { model: TrackStat, as: 'stats', required: false },
      ],
    });

    const filteredTracks = tracksModels
      .map(toPlain)
      .map((t) => ({
        ...t,
        resolved_genre:
          String(t.genre || '').trim() ||
          String(t.artist?.genre || '').trim() ||
          'Uncategorized',
        resolved_status: t.status || 'published',
        artist_name: t.artist?.name || 'Unknown Artist',
      }))
      .filter((t) => {
        if (search && !t.title.toLowerCase().includes(search) && !t.artist_name.toLowerCase().includes(search)) {
          return false;
        }
        if (genre && genre !== 'all' && t.resolved_genre !== genre) return false;
        if (status && status !== 'all' && t.resolved_status !== status) return false;
        return true;
      });

    const trackIds = filteredTracks.map((t) => t.id);
    const startDate = new Date(win.start);
    const endDate = new Date(win.end);
    const prevStartDate = new Date(win.prevStart);
    const prevEndDate = new Date(win.prevEnd);

    const [events, likes, playlistTracks] = trackIds.length
      ? await Promise.all([
          ListeningEvent.findAll({
            where: {
              track_id: { [Op.in]: trackIds },
              listened_at: { [Op.gte]: prevStartDate, [Op.lte]: endDate },
            },
            attributes: ['track_id', 'user_id', 'is_qualified_stream', 'listen_duration', 'completed', 'skipped', 'listened_at'],
          }),
          UserLikesTrack.findAll({
            where: { track_id: { [Op.in]: trackIds } },
            attributes: ['track_id'],
          }),
          PlaylistTrack.findAll({
            where: { track_id: { [Op.in]: trackIds } },
            attributes: ['track_id'],
          }),
        ])
      : [[], [], []];

    const likesMap = new Map();
    for (const l of likes) likesMap.set(l.track_id, (likesMap.get(l.track_id) || 0) + 1);
    const ptMap = new Map();
    for (const pt of playlistTracks) ptMap.set(pt.track_id, (ptMap.get(pt.track_id) || 0) + 1);

    const evMap = new Map();
    for (const ev of events) {
      if (!evMap.has(ev.track_id)) {
        evMap.set(ev.track_id, {
          period_streams: 0,
          prev_streams: 0,
          listeners: new Set(),
          duration: 0,
          total_events: 0,
          completed: 0,
          skipped: 0,
        });
      }
      const m = evMap.get(ev.track_id);
      const ts = new Date(ev.listened_at);
      const qualified = ev.is_qualified_stream !== false;
      if (ts >= startDate && ts <= endDate) {
        if (qualified) m.period_streams += 1;
        if (ev.user_id) m.listeners.add(ev.user_id);
        m.duration += Number(ev.listen_duration || 0);
        m.total_events += 1;
        if (ev.completed) m.completed += 1;
        if (ev.skipped) m.skipped += 1;
      } else if (ts >= prevStartDate && ts < prevEndDate) {
        if (qualified) m.prev_streams += 1;
      }
    }

    const enriched = filteredTracks.map((t) => {
      const m = evMap.get(t.id) || {
        period_streams: 0,
        prev_streams: 0,
        listeners: new Set(),
        duration: 0,
        total_events: 0,
        completed: 0,
        skipped: 0,
      };
      const lifetime = Number(t.stats?.play_count || 0);
      const totalStreams = Math.max(lifetime, m.period_streams);
      return {
        id: t.id,
        title: t.title,
        artist_id: t.artist_id,
        artist_name: t.artist_name,
        genre: t.resolved_genre,
        cover_url: t.cover_url,
        duration: Number(t.duration || 0),
        is_premium_only: Boolean(t.is_premium_only),
        status: t.resolved_status,
        created_at: t.created_at,
        total_streams: totalStreams,
        period_streams: m.period_streams,
        prev_streams: m.prev_streams,
        stream_delta: m.period_streams - m.prev_streams,
        unique_listeners: m.listeners.size,
        total_listen_duration: m.duration,
        avg_listen_duration: m.total_events > 0 ? Number((m.duration / m.total_events).toFixed(1)) : 0,
        completion_rate: m.total_events > 0 ? Number(((m.completed / m.total_events) * 100).toFixed(1)) : 0,
        skip_rate: m.total_events > 0 ? Number(((m.skipped / m.total_events) * 100).toFixed(1)) : 0,
        like_count: likesMap.get(t.id) || 0,
        playlist_additions: ptMap.get(t.id) || 0,
      };
    });

    const sorted = [...enriched].sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (typeof av === 'string' && typeof bv === 'string') {
        const cmp = av.localeCompare(bv) * sortDir;
        if (cmp !== 0) return cmp;
      } else if (sortBy === 'created_at') {
        const cmp = (new Date(av) - new Date(bv)) * sortDir;
        if (cmp !== 0) return cmp;
      } else {
        const cmp = (Number(av || 0) - Number(bv || 0)) * sortDir;
        if (cmp !== 0) return cmp;
      }
      return new Date(b.created_at) - new Date(a.created_at);
    });

    const total = sorted.length;
    const pool = [...enriched]
      .sort((a, b) => b.total_streams - a.total_streams)
      .slice(0, 100);

    return {
      range: win,
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
      },
      items: sorted.slice(offset, offset + limit),
      performance: {
        most_streamed: [...pool].sort((a, b) => b.total_streams - a.total_streams).slice(0, 5),
        least_streamed: [...pool].sort((a, b) => a.total_streams - b.total_streams).slice(0, 5),
        most_liked: [...pool].sort((a, b) => b.like_count - a.like_count).slice(0, 5),
        most_skipped: [...pool].sort((a, b) => b.skip_rate - a.skip_rate).slice(0, 5),
        highest_completion: [...pool].sort((a, b) => b.completion_rate - a.completion_rate).slice(0, 5),
        gaining_popularity: [...pool].filter((r) => r.stream_delta > 0).sort((a, b) => b.stream_delta - a.stream_delta).slice(0, 5),
        losing_popularity: [...pool].filter((r) => r.stream_delta < 0).sort((a, b) => a.stream_delta - b.stream_delta).slice(0, 5),
      },
    };
  }

  async getTrackDetailAnalytics(trackId, params = {}) {
    if (!isUuid(trackId)) {
      throw new NotFoundException(`Track "${trackId}" not found`);
    }
    const win = resolveDateRange(params);
    const trunc = win.granularity;
    const startDate = new Date(win.start);
    const endDate = new Date(win.end);

    const trackModel = await Track.findByPk(trackId, {
      include: [
        { model: Artist, as: 'artist', attributes: ['name', 'avatar_url', 'genre'] },
        { model: TrackStat, as: 'stats', required: false },
      ],
    });
    if (!trackModel) {
      throw new NotFoundException(`Track "${trackId}" not found`);
    }
    const track = toPlain(trackModel);

    const [likeCount, playlistAdditions, periodEvents, likesRows, publicPlaylistsRows, recentRows] =
      await Promise.all([
        UserLikesTrack.count({ where: { track_id: trackId } }),
        PlaylistTrack.count({ where: { track_id: trackId } }),
        ListeningEvent.findAll({
          where: { track_id: trackId, listened_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
          attributes: ['user_id', 'is_qualified_stream', 'listen_duration', 'completed', 'skipped', 'listened_at'],
        }),
        UserLikesTrack.findAll({
          where: { track_id: trackId, created_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
          attributes: ['created_at'],
        }),
        PlaylistTrack.findAll({
          where: { track_id: trackId },
          include: [
            {
              model: Playlist,
              as: 'playlist',
              required: true,
              where: { is_public: true },
              include: [{ model: User, as: 'owner', attributes: ['username'] }],
            },
          ],
          order: [['added_at', 'DESC']],
          limit: 20,
        }),
        ListeningEvent.findAll({
          where: { track_id: trackId },
          include: [{ model: User, as: 'user', attributes: ['username'] }],
          order: [['listened_at', 'DESC']],
          limit: 25,
        }),
      ]);

    let periodStreams = 0;
    let totalListenDuration = 0;
    let completedEvents = 0;
    let skippedEvents = 0;
    const uniqueListeners = new Set();
    const historyMap = new Map();
    const distMap = new Map();

    for (const ev of periodEvents) {
      const qualified = ev.is_qualified_stream !== false;
      const dur = Number(ev.listen_duration || 0);
      if (qualified) periodStreams += 1;
      if (ev.user_id) uniqueListeners.add(ev.user_id);
      totalListenDuration += dur;
      if (ev.completed) completedEvents += 1;
      if (ev.skipped) skippedEvents += 1;

      const bucket = truncateDateUtc(ev.listened_at, trunc);
      if (!historyMap.has(bucket)) {
        historyMap.set(bucket, { bucket, streams: 0, listeners: new Set(), duration_seconds: 0 });
      }
      const h = historyMap.get(bucket);
      if (qualified) h.streams += 1;
      if (ev.user_id) h.listeners.add(ev.user_id);
      h.duration_seconds += dur;

      const label =
        dur < 30 ? '0-29s' : dur < 60 ? '30-59s' : dur < 120 ? '1-2m' : dur < 240 ? '2-4m' : '4m+';
      distMap.set(label, (distMap.get(label) || 0) + 1);
    }

    const likesBucketMap = new Map();
    for (const l of likesRows) {
      const b = truncateDateUtc(l.created_at, trunc);
      likesBucketMap.set(b, (likesBucketMap.get(b) || 0) + 1);
    }

    const totalEvents = periodEvents.length;

    return {
      range: win,
      track: {
        id: track.id,
        title: track.title,
        artist_id: track.artist_id,
        artist_name: track.artist?.name || 'Unknown Artist',
        artist_avatar_url: track.artist?.avatar_url || null,
        genre: track.genre || track.artist?.genre || 'Uncategorized',
        cover_url: track.cover_url,
        duration: Number(track.duration || 0),
        is_premium_only: Boolean(track.is_premium_only),
        status: track.status || 'published',
        created_at: track.created_at,
        last_played_at: track.stats?.last_played_at || null,
      },
      summary: {
        lifetime_streams: Number(track.stats?.play_count || 0),
        period_streams: periodStreams,
        unique_listeners: uniqueListeners.size,
        total_listen_duration: totalListenDuration,
        avg_listen_duration:
          totalEvents > 0 ? Number((totalListenDuration / totalEvents).toFixed(1)) : 0,
        completion_rate:
          totalEvents > 0 ? Number(((completedEvents / totalEvents) * 100).toFixed(1)) : 0,
        skip_rate:
          totalEvents > 0 ? Number(((skippedEvents / totalEvents) * 100).toFixed(1)) : 0,
        like_count: Number(likeCount || 0),
        playlist_additions: Number(playlistAdditions || 0),
      },
      stream_history: Array.from(historyMap.values())
        .sort((a, b) => a.bucket.localeCompare(b.bucket))
        .map((h) => ({
          bucket: h.bucket,
          streams: h.streams,
          unique_listeners: h.listeners.size,
          duration_seconds: h.duration_seconds,
        })),
      duration_distribution: Array.from(distMap.entries()).map(([label, count]) => ({
        label,
        count,
      })),
      likes_over_time: Array.from(likesBucketMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([bucket, likes]) => ({ bucket, likes })),
      public_playlists: publicPlaylistsRows.map((m) => {
        const pt = toPlain(m);
        return {
          id: pt.playlist.id,
          name: pt.playlist.name,
          is_public: pt.playlist.is_public,
          owner_name: pt.playlist.owner?.username || null,
          added_at: pt.added_at,
        };
      }),
      recent_activity: recentRows.map((m) => {
        const r = toPlain(m);
        return {
          id: r.id,
          listened_at: r.listened_at,
          listen_duration: Number(r.listen_duration || 0),
          event_type: r.event_type,
          completed: Boolean(r.completed),
          skipped: Boolean(r.skipped),
          listener_label: r.user_id ? r.user?.username || 'Unknown' : 'Anonymous',
        };
      }),
    };
  }

  async getPlaylistsAnalytics(params = {}) {
    await this._ensureSchemaReady();
    const win = resolveDateRange(params);
    const { page, limit, offset } = parsePagination(params);

    const search = String(params.search || '').trim().toLowerCase();
    const visibility = String(params.visibility || 'all').toLowerCase();
    const status = String(params.status || 'all').toLowerCase();
    if (status !== 'all' && !VALID_PLAYLIST_STATUSES.has(status)) {
      throw new BadRequestException(`Invalid playlist status "${status}"`);
    }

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
    const sortDir = String(params.sortDir || 'desc').toLowerCase() === 'asc' ? 1 : -1;

    const allPlaylistsModels = await Playlist.findAll({
      include: [{ model: User, as: 'owner', attributes: ['id', 'username'] }],
    });
    const allPlaylists = allPlaylistsModels.map(toPlain);

    const creatorMap = new Map();
    for (const pl of allPlaylists) {
      if (!pl.owner) continue;
      if (!creatorMap.has(pl.owner.id)) {
        creatorMap.set(pl.owner.id, {
          id: pl.owner.id,
          username: pl.owner.username,
          playlist_count: 0,
          public_count: 0,
        });
      }
      const c = creatorMap.get(pl.owner.id);
      c.playlist_count += 1;
      if (pl.is_public) c.public_count += 1;
    }

    const filtered = allPlaylists.filter((pl) => {
      const creatorName = (pl.owner?.username || '').toLowerCase();
      if (search && !pl.name.toLowerCase().includes(search) && !creatorName.includes(search)) {
        return false;
      }
      if (visibility === 'public' && !pl.is_public) return false;
      if (visibility === 'private' && pl.is_public) return false;
      if (status !== 'all' && (pl.status || 'active') !== status) return false;
      return true;
    });

    const playlistIds = filtered.map((p) => p.id);
    const startDate = new Date(win.start);
    const endDate = new Date(win.end);
    const prevStartDate = new Date(win.prevStart);
    const prevEndDate = new Date(win.prevEnd);

    const [ptRows, evRows] = playlistIds.length
      ? await Promise.all([
          PlaylistTrack.findAll({
            where: { playlist_id: { [Op.in]: playlistIds } },
            attributes: ['playlist_id'],
          }),
          ListeningEvent.findAll({
            where: { playlist_id: { [Op.in]: playlistIds } },
            attributes: ['playlist_id', 'user_id', 'is_qualified_stream', 'listen_duration', 'listened_at'],
          }),
        ])
      : [[], []];

    const ptCountMap = new Map();
    for (const pt of ptRows) ptCountMap.set(pt.playlist_id, (ptCountMap.get(pt.playlist_id) || 0) + 1);

    const evMap = new Map();
    for (const ev of evRows) {
      if (!evMap.has(ev.playlist_id)) {
        evMap.set(ev.playlist_id, {
          total_streams: 0,
          period_streams: 0,
          prev_streams: 0,
          listeners: new Set(),
          duration: 0,
        });
      }
      const m = evMap.get(ev.playlist_id);
      const qualified = ev.is_qualified_stream !== false;
      const ts = new Date(ev.listened_at);
      if (qualified) m.total_streams += 1;
      if (ts >= startDate && ts <= endDate) {
        if (qualified) m.period_streams += 1;
        if (ev.user_id) m.listeners.add(ev.user_id);
        m.duration += Number(ev.listen_duration || 0);
      } else if (ts >= prevStartDate && ts < prevEndDate) {
        if (qualified) m.prev_streams += 1;
      }
    }

    const mapped = filtered.map((pl) => {
      const m = evMap.get(pl.id) || {
        total_streams: 0,
        period_streams: 0,
        prev_streams: 0,
        listeners: new Set(),
        duration: 0,
      };
      return {
        id: pl.id,
        name: pl.is_public ? pl.name : '[Private Playlist]',
        owner_id: pl.owner_id,
        creator_username: pl.owner?.username || 'Unknown',
        is_public: Boolean(pl.is_public),
        status: pl.status || 'active',
        track_count: ptCountMap.get(pl.id) || 0,
        total_streams: m.total_streams,
        period_streams: m.period_streams,
        stream_delta: m.period_streams - m.prev_streams,
        unique_listeners: m.listeners.size,
        total_listen_duration: m.duration,
        created_at: pl.created_at,
        updated_at: pl.updated_at,
      };
    });

    mapped.sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (typeof av === 'string' && typeof bv === 'string') {
        const cmp = av.localeCompare(bv) * sortDir;
        if (cmp !== 0) return cmp;
      } else if (sortBy === 'created_at' || sortBy === 'updated_at') {
        const cmp = (new Date(av) - new Date(bv)) * sortDir;
        if (cmp !== 0) return cmp;
      } else {
        const cmp = (Number(av || 0) - Number(bv || 0)) * sortDir;
        if (cmp !== 0) return cmp;
      }
      return new Date(b.updated_at) - new Date(a.updated_at);
    });

    const total = mapped.length;
    return {
      range: win,
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
      },
      items: mapped.slice(offset, offset + limit),
      top_creators: Array.from(creatorMap.values())
        .sort((a, b) => b.playlist_count - a.playlist_count)
        .slice(0, 10),
    };
  }

  async getPlaylistDetailAnalytics(playlistId, actorUserId, params = {}) {
    if (!isUuid(playlistId)) {
      throw new NotFoundException(`Playlist "${playlistId}" not found`);
    }
    const win = resolveDateRange(params);
    const trunc = win.granularity;
    const startDate = new Date(win.start);
    const endDate = new Date(win.end);

    const plModel = await Playlist.findByPk(playlistId, {
      include: [{ model: User, as: 'owner', attributes: ['username'] }],
    });
    if (!plModel) {
      throw new NotFoundException(`Playlist "${playlistId}" not found`);
    }
    const pl = toPlain(plModel);
    const canInspectTracks = Boolean(pl.is_public) || pl.owner_id === actorUserId;

    const [periodEvents, allPlaylistEvents, tracksRows] = await Promise.all([
      ListeningEvent.findAll({
        where: { playlist_id: playlistId, listened_at: { [Op.gte]: startDate, [Op.lte]: endDate } },
        attributes: ['user_id', 'is_qualified_stream', 'listen_duration', 'listened_at'],
      }),
      canInspectTracks
        ? ListeningEvent.findAll({
            where: { playlist_id: playlistId },
            attributes: ['track_id', 'is_qualified_stream'],
          })
        : Promise.resolve([]),
      canInspectTracks
        ? PlaylistTrack.findAll({
            where: { playlist_id: playlistId },
            include: [
              {
                model: Track,
                as: 'track',
                required: true,
                include: [
                  { model: Artist, as: 'artist', attributes: ['name'] },
                  { model: TrackStat, as: 'stats', required: false },
                ],
              },
            ],
            order: [['position', 'ASC']],
          })
        : Promise.resolve([]),
    ]);

    let periodStreams = 0;
    let totalListenDuration = 0;
    const uniqueListeners = new Set();
    const historyMap = new Map();

    for (const ev of periodEvents) {
      const qualified = ev.is_qualified_stream !== false;
      if (qualified) periodStreams += 1;
      if (ev.user_id) uniqueListeners.add(ev.user_id);
      totalListenDuration += Number(ev.listen_duration || 0);

      const bucket = truncateDateUtc(ev.listened_at, trunc);
      if (!historyMap.has(bucket)) {
        historyMap.set(bucket, { bucket, streams: 0, listeners: new Set() });
      }
      const h = historyMap.get(bucket);
      if (qualified) h.streams += 1;
      if (ev.user_id) h.listeners.add(ev.user_id);
    }

    const plStreamByTrack = new Map();
    for (const ev of allPlaylistEvents) {
      if (ev.is_qualified_stream !== false) {
        plStreamByTrack.set(ev.track_id, (plStreamByTrack.get(ev.track_id) || 0) + 1);
      }
    }

    return {
      range: win,
      privacy_restricted: !canInspectTracks,
      playlist: {
        id: pl.id,
        name: canInspectTracks ? pl.name : '[Private Playlist]',
        owner_id: pl.owner_id,
        creator_username: pl.owner?.username || 'Unknown',
        is_public: Boolean(pl.is_public),
        status: pl.status || 'active',
        created_at: pl.created_at,
        updated_at: pl.updated_at,
      },
      summary: {
        period_streams: periodStreams,
        unique_listeners: uniqueListeners.size,
        total_listen_duration: totalListenDuration,
        track_count: tracksRows.length,
      },
      engagement_over_time: Array.from(historyMap.values())
        .sort((a, b) => a.bucket.localeCompare(b.bucket))
        .map((h) => ({
          bucket: h.bucket,
          streams: h.streams,
          unique_listeners: h.listeners.size,
        })),
      tracks: tracksRows.map((m) => {
        const pt = toPlain(m);
        const t = pt.track;
        return {
          id: t.id,
          position: pt.position,
          title: t.title,
          artist_name: t.artist?.name || 'Unknown Artist',
          cover_url: t.cover_url,
          duration: Number(t.duration || 0),
          total_streams: Number(t.stats?.play_count || 0),
          playlist_streams: plStreamByTrack.get(t.id) || 0,
          added_at: pt.added_at,
        };
      }),
    };
  }

  async getArtistDetailAnalytics(artistId, params = {}) {
    if (!isUuid(artistId)) {
      throw new NotFoundException(`Artist "${artistId}" not found`);
    }
    const win = resolveDateRange(params);
    const startDate = new Date(win.start);
    const endDate = new Date(win.end);
    const twelveMonthsAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);

    const artistModel = await Artist.findByPk(artistId);
    if (!artistModel) {
      throw new NotFoundException(`Artist "${artistId}" not found`);
    }
    const artist = toPlain(artistModel);

    const [followersCount, tracksModels] = await Promise.all([
      UserFollowArtist.count({ where: { artist_id: artistId } }),
      Track.findAll({
        where: { artist_id: artistId },
        include: [{ model: TrackStat, as: 'stats', required: false }],
      }),
    ]);

    const tracks = tracksModels.map(toPlain);
    const trackIds = tracks.map((t) => t.id);

    const [likesRows, ptCount, events] = trackIds.length
      ? await Promise.all([
          UserLikesTrack.findAll({
            where: { track_id: { [Op.in]: trackIds } },
            attributes: ['track_id'],
          }),
          PlaylistTrack.count({ where: { track_id: { [Op.in]: trackIds } } }),
          ListeningEvent.findAll({
            where: {
              track_id: { [Op.in]: trackIds },
              listened_at: { [Op.gte]: new Date(Math.min(startDate.getTime(), twelveMonthsAgo.getTime())) },
            },
            attributes: ['track_id', 'user_id', 'is_qualified_stream', 'listen_duration', 'listened_at'],
          }),
        ])
      : [[], 0, []];

    const likesByTrack = new Map();
    for (const l of likesRows) likesByTrack.set(l.track_id, (likesByTrack.get(l.track_id) || 0) + 1);

    let periodStreams = 0;
    let totalListenDuration = 0;
    const uniqueListeners = new Set();
    const monthlyMap = new Map();

    for (const ev of events) {
      const ts = new Date(ev.listened_at);
      const qualified = ev.is_qualified_stream !== false;
      if (ts >= startDate && ts <= endDate) {
        if (qualified) periodStreams += 1;
        if (ev.user_id) uniqueListeners.add(ev.user_id);
        totalListenDuration += Number(ev.listen_duration || 0);
      }
      if (ts >= twelveMonthsAgo) {
        const mKey = truncateDateUtc(ts, 'month');
        if (!monthlyMap.has(mKey)) {
          monthlyMap.set(mKey, { month: mKey, listeners: new Set(), streams: 0 });
        }
        const m = monthlyMap.get(mKey);
        if (ev.user_id) m.listeners.add(ev.user_id);
        if (qualified) m.streams += 1;
      }
    }

    const lifetimeStreams = tracks.reduce((s, t) => s + Number(t.stats?.play_count || 0), 0);
    const topTracks = tracks
      .map((t) => ({
        id: t.id,
        title: t.title,
        cover_url: t.cover_url,
        duration: Number(t.duration || 0),
        total_streams: Number(t.stats?.play_count || 0),
        like_count: likesByTrack.get(t.id) || 0,
      }))
      .sort((a, b) => b.total_streams - a.total_streams || b.like_count - a.like_count)
      .slice(0, 10);

    return {
      range: win,
      artist: {
        id: artist.id,
        name: artist.name,
        avatar_url: artist.avatar_url,
        bio: artist.bio || null,
        genre: artist.genre || 'Uncategorized',
        is_verified: Boolean(artist.is_verified),
        followers_count: Number(followersCount || 0),
        total_tracks: tracks.length,
      },
      summary: {
        lifetime_streams: lifetimeStreams,
        period_streams: periodStreams,
        unique_listeners: uniqueListeners.size,
        total_listen_duration: totalListenDuration,
        total_likes: likesRows.length,
        playlist_additions: Number(ptCount || 0),
      },
      monthly_trends: Array.from(monthlyMap.values())
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((m) => ({
          month: m.month,
          monthly_listeners: m.listeners.size,
          streams: m.streams,
        })),
      top_tracks: topTracks,
    };
  }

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

    const track = await Track.findByPk(id);
    if (!track) {
      throw new NotFoundException(`Track "${id}" not found`);
    }

    const patch = { updated_at: new Date() };
    if (title !== undefined && title !== null) patch.title = title;
    if (genre !== undefined && genre !== null) patch.genre = genre;
    if (status !== undefined && status !== null) patch.status = status;
    if (prem !== null) patch.is_premium_only = prem;

    const updated = await track.update(patch);
    const plain = toPlain(updated);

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
    return {
      id: plain.id,
      title: plain.title,
      genre: plain.genre,
      status: plain.status,
      is_premium_only: plain.is_premium_only,
      updated_at: plain.updated_at,
    };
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

    const playlist = await Playlist.findByPk(id);
    if (!playlist) {
      throw new NotFoundException(`Playlist "${id}" not found`);
    }

    const patch = { updated_at: new Date() };
    if (status !== undefined && status !== null) patch.status = status;
    if (pub !== null) patch.is_public = pub;

    const updated = await playlist.update(patch);
    const plain = toPlain(updated);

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
    return {
      id: plain.id,
      is_public: plain.is_public,
      status: plain.status,
      updated_at: plain.updated_at,
    };
  }

  async removePlaylistAdmin(id, actor, ip) {
    if (!isUuid(id)) {
      throw new NotFoundException(`Playlist "${id}" not found`);
    }
    const playlist = await Playlist.findByPk(id);
    if (!playlist) {
      throw new NotFoundException(`Playlist "${id}" not found`);
    }
    await playlist.update({ status: 'removed', is_public: false, updated_at: new Date() });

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

  async getAuditLogs(params = {}) {
    await this._ensureSchemaReady();
    const { page, limit, offset } = parsePagination(params);
    const action = String(params.action || '').trim();
    const targetType = String(params.targetType || '').trim();

    const where = {};
    if (action) where.action = action;
    if (targetType) where.target_type = targetType;

    const { count, rows } = await AdminAuditLog.findAndCountAll({
      where,
      include: [{ model: User, as: 'actor', attributes: ['username'] }],
      order: [['created_at', 'DESC']],
      limit,
      offset,
    });

    const total = Number(count || 0);
    return {
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
      },
      items: rows.map((m) => {
        const l = toPlain(m);
        return {
          id: l.id,
          actor_id: l.actor_id,
          actor_username: l.actor?.username || null,
          actor_role: l.actor_role,
          action: l.action,
          target_type: l.target_type,
          target_id: l.target_id,
          details_json: l.details_json,
          ip_address: l.ip_address,
          created_at: l.created_at,
        };
      }),
    };
  }
}
