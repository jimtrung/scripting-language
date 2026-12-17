import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { Op, isUuid } from '../database/orm';
import {
  Artist,
  Track,
  TrackStat,
  TrackDailyAnalytics,
  ListeningEvent,
  UserLikesTrack,
  PlaylistTrack,
  UserFollowArtist,
} from '../database/models';
import { getMetricRules } from '../track/playback-analytics.service';
import { getRedisClient } from '../auth/otp-store';

const CACHE_TTL_SECONDS = 30;
const memoryCache = new Map();

const VALID_RANGES = new Set(['7d', '30d', '90d', '12m', 'custom']);
const VALID_GRANULARITIES = new Set(['day', 'week', 'month']);
const VALID_TRACK_STATUSES = new Set(['published', 'hidden', 'removed']);
const VALID_SORT_OPTIONS = new Set([
  'most_played',
  'most_liked',
  'recent_performance',
  'release_date',
]);

function toPlain(item) {
  return item && typeof item.get === 'function' ? item.get({ plain: true }) : item;
}

function toUtcDateKey(dateValue) {
  const d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  return d.toISOString().slice(0, 10);
}

function truncateDateKey(dateValue, granularity) {
  const d = new Date(dateValue);
  if (granularity === 'month') {
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  }
  if (granularity === 'week') {
    const day = d.getUTCDay();
    const diffToMonday = (day + 6) % 7;
    const monday = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMonday),
    );
    return monday.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

export function resolveArtistDateRange({
  range = '30d',
  startDate = null,
  endDate = null,
  granularity = null,
} = {}) {
  const preset = String(range || '30d').toLowerCase();
  if (!VALID_RANGES.has(preset)) {
    throw new BadRequestException(
      `Invalid range "${range}". Allowed: 7d, 30d, 90d, 12m, custom`,
    );
  }

  const now = new Date();
  let start;
  let end = now;

  if (preset === 'custom') {
    if (!startDate || !endDate) {
      throw new BadRequestException('Custom range requires both startDate and endDate');
    }
    start = new Date(startDate);
    end = /^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())
      ? new Date(`${String(endDate).trim()}T23:59:59.999Z`)
      : new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Invalid startDate or endDate');
    }
    if (end < start) {
      throw new BadRequestException('endDate must be on or after startDate');
    }
    if (end.getTime() - start.getTime() > 366 * 2 * 24 * 60 * 60 * 1000) {
      throw new BadRequestException('Date range cannot exceed 2 years');
    }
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
    throw new BadRequestException('granularity must be "day", "week", or "month"');
  }
  if (!resolvedGranularity) {
    if (spanMs <= 45 * 24 * 60 * 60 * 1000) resolvedGranularity = 'day';
    else if (spanMs <= 180 * 24 * 60 * 60 * 1000) resolvedGranularity = 'week';
    else resolvedGranularity = 'month';
  }

  return {
    preset,
    start,
    end,
    prevStart,
    prevEnd,
    granularity: resolvedGranularity,
  };
}

/**
 * Honest period-over-period comparison:
 * Returns change_percent = null and has_comparison = false when previous === 0
 * so the frontend never displays fabricated growth percentages.
 */
export function buildMetricComparison(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev === 0) {
    return {
      value: cur,
      previous: 0,
      change_percent: null,
      has_comparison: false,
      trend: cur > 0 ? 'up' : 'flat',
    };
  }
  const pct = Number((((cur - prev) / prev) * 100).toFixed(1));
  return {
    value: cur,
    previous: prev,
    change_percent: pct,
    has_comparison: true,
    trend: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
  };
}

export function getDocumentedMetricDefinitions() {
  const rules = getMetricRules();
  return {
    total_plays:
      'Total valid playback sessions recorded (deduplicated per session + track + play index).',
    qualified_plays: `Playback sessions meeting the listening threshold (>= ${rules.QUALIFIED_STREAM_MIN_SECONDS}s, or >= ${Math.round(rules.SHORT_TRACK_QUALIFY_RATIO * 100)}% for tracks under ${rules.SHORT_TRACK_DURATION_SECONDS}s, minimum ${rules.MIN_SHORT_TRACK_SECONDS}s).`,
    unique_listeners:
      'Distinct authenticated listeners within the selected period. Anonymous playback sessions are tracked separately.',
    average_listening_duration:
      'Total valid listening duration (seconds) divided by valid playback sessions.',
    completion_rate: `Percentage of qualified plays reaching >= ${Math.round(rules.COMPLETION_RATIO * 100)}% of track duration (completed_plays / qualified_plays).`,
    skip_rate:
      'Percentage of qualified plays explicitly skipped before reaching the completion threshold (skipped_plays / qualified_plays).',
    likes: 'Total likes recorded on the artist’s tracks.',
    playlist_additions: 'Total times the artist’s tracks were added to playlists.',
  };
}

function summarizeEvents(events) {
  let totalPlays = 0;
  let qualifiedPlays = 0;
  let completedPlays = 0;
  let skippedPlays = 0;
  let totalListeningTime = 0;
  const authUsers = new Set();
  const anonSessions = new Set();

  for (const ev of events) {
    totalPlays += 1;
    if (ev.is_qualified_stream) qualifiedPlays += 1;
    if (ev.completed) completedPlays += 1;
    if (ev.skipped) skippedPlays += 1;
    totalListeningTime += Math.max(0, Number(ev.listen_duration || 0));
    if (ev.user_id) {
      authUsers.add(ev.user_id);
    } else if (ev.session_id) {
      anonSessions.add(ev.session_id);
    }
  }

  const avgDuration = totalPlays > 0 ? Math.round(totalListeningTime / totalPlays) : 0;
  const completionRate =
    qualifiedPlays > 0 ? Number(((completedPlays / qualifiedPlays) * 100).toFixed(1)) : 0;
  const skipRate =
    qualifiedPlays > 0 ? Number(((skippedPlays / qualifiedPlays) * 100).toFixed(1)) : 0;

  return {
    total_plays: totalPlays,
    qualified_plays: qualifiedPlays,
    unique_listeners: authUsers.size,
    anonymous_sessions: anonSessions.size,
    total_listening_time: totalListeningTime,
    average_listening_duration: avgDuration,
    completed_plays: completedPlays,
    skipped_plays: skippedPlays,
    completion_rate: completionRate,
    skip_rate: skipRate,
  };
}

@Injectable()
export class ArtistAnalyticsService {
  async _getCached(key) {
    if (process.env.NODE_ENV === 'test') return null;
    try {
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        const raw = await redis.get(key);
        if (raw) return JSON.parse(raw);
      }
    } catch {
      // fallback
    }
    const hit = memoryCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
    return null;
  }

  async _setCached(key, value) {
    if (process.env.NODE_ENV === 'test') return;
    try {
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        await redis.set(key, JSON.stringify(value), 'EX', CACHE_TTL_SECONDS);
        return;
      }
    } catch {
      // fallback
    }
    memoryCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000 });
  }

  /**
   * Strict backend ownership resolver:
   * - Regular artists can ONLY access their own Artist entity (never another artistId).
   * - Administrators may optionally inspect a specific artist via `?artistId=...`.
   */
  async resolveAuthorizedArtist(actor, requestedArtistId = null) {
    if (!actor || !isUuid(actor.userId)) {
      throw new ForbiddenException('Authenticated artist account required');
    }

    if (requestedArtistId) {
      if (!isUuid(requestedArtistId)) {
        throw new BadRequestException('Invalid artistId');
      }
      if (actor.role === 'admin') {
        const target = await Artist.findByPk(requestedArtistId);
        if (!target) throw new NotFoundException('Artist not found');
        return toPlain(target);
      }
      const own = await Artist.findOne({ where: { user_id: actor.userId } });
      if (!own || own.id !== requestedArtistId) {
        throw new ForbiddenException('You do not have permission to access another artist’s analytics');
      }
      return toPlain(own);
    }

    const artist = await Artist.findOne({ where: { user_id: actor.userId } });
    if (!artist) {
      throw new NotFoundException('Artist profile not found for this account');
    }
    return toPlain(artist);
  }

  /**
   * Strict track ownership verification:
   * Prevents IDOR / accessing another artist's track analytics by swapping trackId.
   */
  async assertTrackAnalyticsAccess(actor, trackId) {
    if (!isUuid(trackId)) {
      throw new NotFoundException('Track not found');
    }
    const trackModel = await Track.findByPk(trackId, {
      include: [
        { model: Artist, as: 'artist', attributes: ['id', 'user_id', 'name'] },
        { model: TrackStat, as: 'stats', required: false },
      ],
    });
    if (!trackModel) {
      throw new NotFoundException('Track not found');
    }
    const track = toPlain(trackModel);
    if (actor.role !== 'admin') {
      const ownArtist = await Artist.findOne({
        where: { user_id: actor.userId },
        attributes: ['id'],
      });
      if (!ownArtist || track.artist_id !== ownArtist.id) {
        throw new ForbiddenException(
          'You do not have permission to view analytics for this track',
        );
      }
    }
    return track;
  }

  // ---------------------------------------------------------------------------
  // 1. Artist Overview Dashboard
  // ---------------------------------------------------------------------------
  async getOverview(actor, query = {}) {
    const artist = await this.resolveAuthorizedArtist(actor, query.artistId || null);
    const { preset, start, end, prevStart, prevEnd } = resolveArtistDateRange(query);

    const cacheKey = `artist:analytics:overview:${artist.id}:${preset}:${start.toISOString().slice(0, 10)}:${end.toISOString().slice(0, 10)}`;
    const cached = await this._getCached(cacheKey);
    if (cached) return cached;

    const [tracksModels, followersCount] = await Promise.all([
      Track.findAll({
        where: { artist_id: artist.id },
        include: [{ model: TrackStat, as: 'stats', required: false }],
      }),
      UserFollowArtist.count({ where: { artist_id: artist.id } }),
    ]);

    const tracks = tracksModels.map(toPlain);
    const trackIds = tracks.map((t) => t.id);
    const publishedTracks = tracks.filter((t) => (t.status || 'published') === 'published').length;

    if (trackIds.length === 0) {
      const emptyResult = {
        artist: { id: artist.id, name: artist.name, avatar_url: artist.avatar_url },
        range: { preset, start: start.toISOString(), end: end.toISOString() },
        kpis: {
          total_plays: buildMetricComparison(0, 0),
          qualified_plays: buildMetricComparison(0, 0),
          unique_listeners: buildMetricComparison(0, 0),
          anonymous_sessions: 0,
          plays_today: 0,
          plays_last_7_days: 0,
          plays_last_30_days: 0,
          published_tracks: 0,
          total_tracks: 0,
          total_likes: buildMetricComparison(0, 0),
          total_playlist_additions: buildMetricComparison(0, 0),
          followers_count: Number(followersCount || 0),
          average_listening_duration: 0,
          completion_rate: 0,
          skip_rate: 0,
        },
        metric_definitions: getDocumentedMetricDefinitions(),
      };
      await this._setCached(cacheKey, emptyResult);
      return emptyResult;
    }

    const now = new Date();
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const earliestNeeded = new Date(Math.min(prevStart.getTime(), thirtyDaysAgo.getTime()));

    const [events, allLikes, allPlaylistAdds] = await Promise.all([
      ListeningEvent.findAll({
        where: {
          track_id: { [Op.in]: trackIds },
          listened_at: { [Op.gte]: earliestNeeded, [Op.lte]: now },
        },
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
        where: { track_id: { [Op.in]: trackIds } },
        attributes: ['track_id', 'created_at'],
      }),
      PlaylistTrack.findAll({
        where: { track_id: { [Op.in]: trackIds } },
        attributes: ['track_id', 'added_at'],
      }),
    ]);

    const currentEvents = [];
    const previousEvents = [];
    let playsToday = 0;
    let plays7d = 0;
    let plays30d = 0;

    for (const ev of events) {
      const ts = new Date(ev.listened_at).getTime();
      if (ts >= start.getTime() && ts <= end.getTime()) currentEvents.push(ev);
      else if (ts >= prevStart.getTime() && ts < prevEnd.getTime()) previousEvents.push(ev);

      if (ev.is_qualified_stream) {
        if (ts >= startOfToday.getTime()) playsToday += 1;
        if (ts >= sevenDaysAgo.getTime()) plays7d += 1;
        if (ts >= thirtyDaysAgo.getTime()) plays30d += 1;
      }
    }

    const curSummary = summarizeEvents(currentEvents);
    const prevSummary = summarizeEvents(previousEvents);

    let likesCurrentPeriod = 0;
    let likesPrevPeriod = 0;
    for (const lk of allLikes) {
      const ts = new Date(lk.created_at).getTime();
      if (ts >= start.getTime() && ts <= end.getTime()) likesCurrentPeriod += 1;
      else if (ts >= prevStart.getTime() && ts < prevEnd.getTime()) likesPrevPeriod += 1;
    }

    let playlistCurrentPeriod = 0;
    let playlistPrevPeriod = 0;
    for (const pa of allPlaylistAdds) {
      const ts = new Date(pa.added_at).getTime();
      if (ts >= start.getTime() && ts <= end.getTime()) playlistCurrentPeriod += 1;
      else if (ts >= prevStart.getTime() && ts < prevEnd.getTime()) playlistPrevPeriod += 1;
    }

    const lifetimePlays = tracks.reduce((sum, t) => sum + Number(t.stats?.play_count || 0), 0);

    const result = {
      artist: { id: artist.id, name: artist.name, avatar_url: artist.avatar_url },
      range: { preset, start: start.toISOString(), end: end.toISOString() },
      kpis: {
        lifetime_plays: lifetimePlays,
        total_plays: buildMetricComparison(curSummary.total_plays, prevSummary.total_plays),
        qualified_plays: buildMetricComparison(curSummary.qualified_plays, prevSummary.qualified_plays),
        unique_listeners: buildMetricComparison(curSummary.unique_listeners, prevSummary.unique_listeners),
        anonymous_sessions: curSummary.anonymous_sessions,
        plays_today: playsToday,
        plays_last_7_days: plays7d,
        plays_last_30_days: plays30d,
        published_tracks: publishedTracks,
        total_tracks: tracks.length,
        total_likes: {
          ...buildMetricComparison(likesCurrentPeriod, likesPrevPeriod),
          lifetime: allLikes.length,
        },
        total_playlist_additions: {
          ...buildMetricComparison(playlistCurrentPeriod, playlistPrevPeriod),
          lifetime: allPlaylistAdds.length,
        },
        followers_count: Number(followersCount || 0),
        average_listening_duration: curSummary.average_listening_duration,
        completion_rate: curSummary.completion_rate,
        skip_rate: curSummary.skip_rate,
      },
      metric_definitions: getDocumentedMetricDefinitions(),
    };

    await this._setCached(cacheKey, result);
    return result;
  }

  // ---------------------------------------------------------------------------
  // 2. Artist Tracks Performance List (Search, Sort, Filter, Paginate)
  // ---------------------------------------------------------------------------
  async getTracksPerformance(actor, query = {}) {
    const artist = await this.resolveAuthorizedArtist(actor, query.artistId || null);

    const search = String(query.search || '').trim();
    const status = String(query.status || '').trim().toLowerCase();
    const sort = VALID_SORT_OPTIONS.has(String(query.sort || '').toLowerCase())
      ? String(query.sort).toLowerCase()
      : 'most_played';
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(query.pageSize, 10) || 15, 1), 100);

    const where = { artist_id: artist.id };
    if (search) {
      where.title = { [Op.iLike]: `%${search}%` };
    }
    if (status && VALID_TRACK_STATUSES.has(status)) {
      where.status = status;
    }
    if (query.releasedAfter || query.releasedBefore) {
      where.created_at = {};
      if (query.releasedAfter) {
        const d = new Date(query.releasedAfter);
        if (!Number.isNaN(d.getTime())) where.created_at[Op.gte] = d;
      }
      if (query.releasedBefore) {
        const d = new Date(query.releasedBefore);
        if (!Number.isNaN(d.getTime())) {
          d.setUTCHours(23, 59, 59, 999);
          where.created_at[Op.lte] = d;
        }
      }
      if (Object.keys(where.created_at).length === 0) delete where.created_at;
    }

    const trackModels = await Track.findAll({
      where,
      include: [{ model: TrackStat, as: 'stats', required: false }],
      order: [['created_at', 'DESC']],
    });
    const tracks = trackModels.map(toPlain);
    const trackIds = tracks.map((t) => t.id);

    if (trackIds.length === 0) {
      return { items: [], total: 0, page, pageSize };
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [events, likes, playlistAdds] = await Promise.all([
      ListeningEvent.findAll({
        where: { track_id: { [Op.in]: trackIds } },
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
        where: { track_id: { [Op.in]: trackIds } },
        attributes: ['track_id'],
      }),
      PlaylistTrack.findAll({
        where: { track_id: { [Op.in]: trackIds } },
        attributes: ['track_id'],
      }),
    ]);

    const eventsByTrack = new Map();
    const recentPlaysByTrack = new Map();
    for (const ev of events) {
      if (!eventsByTrack.has(ev.track_id)) eventsByTrack.set(ev.track_id, []);
      eventsByTrack.get(ev.track_id).push(ev);
      if (ev.is_qualified_stream && new Date(ev.listened_at) >= thirtyDaysAgo) {
        recentPlaysByTrack.set(ev.track_id, (recentPlaysByTrack.get(ev.track_id) || 0) + 1);
      }
    }

    const likesByTrack = new Map();
    for (const lk of likes) {
      likesByTrack.set(lk.track_id, (likesByTrack.get(lk.track_id) || 0) + 1);
    }

    const playlistByTrack = new Map();
    for (const pa of playlistAdds) {
      playlistByTrack.set(pa.track_id, (playlistByTrack.get(pa.track_id) || 0) + 1);
    }

    const enriched = tracks.map((t) => {
      const evs = eventsByTrack.get(t.id) || [];
      const summary = summarizeEvents(evs);
      const totalPlays = Math.max(Number(t.stats?.play_count || 0), summary.qualified_plays);
      return {
        id: t.id,
        title: t.title,
        cover_url: t.cover_url,
        genre: t.genre || null,
        duration: Number(t.duration || 0),
        status: t.status || 'published',
        is_premium_only: Boolean(t.is_premium_only),
        release_date: t.created_at,
        total_plays: totalPlays,
        play_events: summary.total_plays,
        qualified_plays: summary.qualified_plays,
        recent_30d_plays: recentPlaysByTrack.get(t.id) || 0,
        unique_listeners: summary.unique_listeners,
        anonymous_sessions: summary.anonymous_sessions,
        likes: likesByTrack.get(t.id) || 0,
        playlist_additions: playlistByTrack.get(t.id) || 0,
        average_listening_duration: summary.average_listening_duration,
        completion_rate: summary.completion_rate,
        skip_rate: summary.skip_rate,
      };
    });

    enriched.sort((a, b) => {
      if (sort === 'most_liked') {
        return b.likes - a.likes || b.total_plays - a.total_plays;
      }
      if (sort === 'recent_performance') {
        return b.recent_30d_plays - a.recent_30d_plays || b.total_plays - a.total_plays;
      }
      if (sort === 'release_date') {
        return new Date(b.release_date) - new Date(a.release_date);
      }
      return b.total_plays - a.total_plays || b.likes - a.likes;
    });

    const total = enriched.length;
    const items = enriched.slice((page - 1) * pageSize, page * pageSize);

    return { items, total, page, pageSize };
  }

  // ---------------------------------------------------------------------------
  // 3. Detailed Single-Track Analytics
  // ---------------------------------------------------------------------------
  async getTrackAnalytics(actor, trackId, query = {}) {
    const track = await this.assertTrackAnalyticsAccess(actor, trackId);
    const { preset, start, end, prevStart, prevEnd } = resolveArtistDateRange(query);

    const [events, allLikes, allPlaylistAdds] = await Promise.all([
      ListeningEvent.findAll({
        where: {
          track_id: track.id,
          listened_at: { [Op.gte]: prevStart, [Op.lte]: end },
        },
        attributes: [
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
        where: { track_id: track.id },
        attributes: ['created_at'],
      }),
      PlaylistTrack.findAll({
        where: { track_id: track.id },
        attributes: ['added_at'],
      }),
    ]);

    const currentEvents = [];
    const prevEvents = [];
    for (const ev of events) {
      const ts = new Date(ev.listened_at).getTime();
      if (ts >= start.getTime() && ts <= end.getTime()) currentEvents.push(ev);
      else if (ts >= prevStart.getTime() && ts < prevEnd.getTime()) prevEvents.push(ev);
    }

    const cur = summarizeEvents(currentEvents);
    const prev = summarizeEvents(prevEvents);

    let periodLikes = 0;
    let prevLikes = 0;
    for (const lk of allLikes) {
      const ts = new Date(lk.created_at).getTime();
      if (ts >= start.getTime() && ts <= end.getTime()) periodLikes += 1;
      else if (ts >= prevStart.getTime() && ts < prevEnd.getTime()) prevLikes += 1;
    }

    let periodPlaylistAdds = 0;
    let prevPlaylistAdds = 0;
    for (const pa of allPlaylistAdds) {
      const ts = new Date(pa.added_at).getTime();
      if (ts >= start.getTime() && ts <= end.getTime()) periodPlaylistAdds += 1;
      else if (ts >= prevStart.getTime() && ts < prevEnd.getTime()) prevPlaylistAdds += 1;
    }

    return {
      track: {
        id: track.id,
        title: track.title,
        cover_url: track.cover_url,
        genre: track.genre || null,
        duration: Number(track.duration || 0),
        status: track.status || 'published',
        is_premium_only: Boolean(track.is_premium_only),
        release_date: track.created_at,
        lifetime_plays: Number(track.stats?.play_count || 0),
      },
      range: { preset, start: start.toISOString(), end: end.toISOString() },
      metrics: {
        total_play_events: buildMetricComparison(cur.total_plays, prev.total_plays),
        qualified_plays: buildMetricComparison(cur.qualified_plays, prev.qualified_plays),
        unique_listeners: buildMetricComparison(cur.unique_listeners, prev.unique_listeners),
        anonymous_sessions: cur.anonymous_sessions,
        total_listening_time: cur.total_listening_time,
        average_listening_duration: cur.average_listening_duration,
        completion_rate: cur.completion_rate,
        skip_rate: cur.skip_rate,
        likes: {
          ...buildMetricComparison(periodLikes, prevLikes),
          lifetime: allLikes.length,
        },
        playlist_additions: {
          ...buildMetricComparison(periodPlaylistAdds, prevPlaylistAdds),
          lifetime: allPlaylistAdds.length,
        },
      },
      metric_definitions: getDocumentedMetricDefinitions(),
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Track Time-Series Timeline (Uses Daily Summary Table + Live Today Merge)
  // ---------------------------------------------------------------------------
  async getTrackTimeline(actor, trackId, query = {}) {
    const track = await this.assertTrackAnalyticsAccess(actor, trackId);
    const { preset, start, end, granularity } = resolveArtistDateRange(query);

    const startKey = toUtcDateKey(start);
    const endKey = toUtcDateKey(end);
    const todayKey = toUtcDateKey(new Date());

    // Fetch pre-aggregated daily rows from track_daily_analytics
    const dailyRows = await TrackDailyAnalytics.findAll({
      where: {
        track_id: track.id,
        analytics_date: { [Op.between]: [startKey, endKey] },
      },
      order: [['analytics_date', 'ASC']],
    });

    const dailyMap = new Map();
    for (const row of dailyRows) {
      const plain = toPlain(row);
      dailyMap.set(String(plain.analytics_date).slice(0, 10), {
        total_plays: Number(plain.total_plays || 0),
        qualified_plays: Number(plain.qualified_plays || 0),
        unique_listeners: Number(plain.unique_listeners || 0),
        anonymous_sessions: Number(plain.anonymous_sessions || 0),
        total_listening_time: Number(plain.total_listening_time || 0),
        likes: Number(plain.likes || 0),
        playlist_additions: Number(plain.playlist_additions || 0),
        completed_plays: Number(plain.completed_plays || 0),
        skipped_plays: Number(plain.skipped_plays || 0),
      });
    }

    // If summary table has no rows yet OR range includes today, supplement from raw events
    // so artists always see fresh real-time stats without waiting for the next cron tick.
    const needsRawFallback = dailyMap.size === 0 || (endKey >= todayKey && startKey <= todayKey);
    if (needsRawFallback) {
      const rawStart = dailyMap.size === 0 ? start : new Date(`${todayKey}T00:00:00.000Z`);
      const [rawEvents, rawLikes, rawAdds] = await Promise.all([
        ListeningEvent.findAll({
          where: {
            track_id: track.id,
            listened_at: { [Op.between]: [rawStart, end] },
          },
          attributes: [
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
          where: {
            track_id: track.id,
            created_at: { [Op.between]: [rawStart, end] },
          },
          attributes: ['created_at'],
        }),
        PlaylistTrack.findAll({
          where: {
            track_id: track.id,
            added_at: { [Op.between]: [rawStart, end] },
          },
          attributes: ['added_at'],
        }),
      ]);

      const rawDayBuckets = new Map();
      const ensureRawDay = (dKey) => {
        if (!rawDayBuckets.has(dKey)) {
          rawDayBuckets.set(dKey, {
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
        return rawDayBuckets.get(dKey);
      };

      for (const ev of rawEvents) {
        const dKey = toUtcDateKey(ev.listened_at);
        const b = ensureRawDay(dKey);
        b.total_plays += 1;
        if (ev.is_qualified_stream) b.qualified_plays += 1;
        if (ev.completed) b.completed_plays += 1;
        if (ev.skipped) b.skipped_plays += 1;
        b.total_listening_time += Math.max(0, Number(ev.listen_duration || 0));
        if (ev.user_id) b.authUsers.add(ev.user_id);
        else if (ev.session_id) b.anonSessions.add(ev.session_id);
      }
      for (const lk of rawLikes) {
        ensureRawDay(toUtcDateKey(lk.created_at)).likes += 1;
      }
      for (const pa of rawAdds) {
        ensureRawDay(toUtcDateKey(pa.added_at)).playlist_additions += 1;
      }

      for (const [dKey, b] of rawDayBuckets.entries()) {
        if (!dailyMap.has(dKey) || dKey === todayKey) {
          dailyMap.set(dKey, {
            total_plays: b.total_plays,
            qualified_plays: b.qualified_plays,
            unique_listeners: b.authUsers.size,
            anonymous_sessions: b.anonSessions.size,
            total_listening_time: b.total_listening_time,
            likes: b.likes,
            playlist_additions: b.playlist_additions,
            completed_plays: b.completed_plays,
            skipped_plays: b.skipped_plays,
          });
        }
      }
    }

    // Roll up daily buckets into requested granularity (day / week / month)
    const grouped = new Map();
    const cursor = new Date(`${startKey}T00:00:00.000Z`);
    const endCursor = new Date(`${endKey}T00:00:00.000Z`);
    while (cursor <= endCursor) {
      const dKey = toUtcDateKey(cursor);
      const bucketKey = truncateDateKey(cursor, granularity);
      if (!grouped.has(bucketKey)) {
        grouped.set(bucketKey, {
          bucket: bucketKey,
          total_plays: 0,
          qualified_plays: 0,
          unique_listeners: 0,
          anonymous_sessions: 0,
          listening_time: 0,
          likes: 0,
          playlist_additions: 0,
          completed_plays: 0,
          skipped_plays: 0,
        });
      }
      const src = dailyMap.get(dKey);
      if (src) {
        const g = grouped.get(bucketKey);
        g.total_plays += src.total_plays;
        g.qualified_plays += src.qualified_plays;
        g.unique_listeners += src.unique_listeners;
        g.anonymous_sessions += src.anonymous_sessions;
        g.listening_time += src.total_listening_time;
        g.likes += src.likes;
        g.playlist_additions += src.playlist_additions;
        g.completed_plays += src.completed_plays;
        g.skipped_plays += src.skipped_plays;
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    return {
      track_id: track.id,
      range: { preset, start: start.toISOString(), end: end.toISOString(), granularity },
      series: [...grouped.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)),
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Artist Audience & Listener Engagement
  // ---------------------------------------------------------------------------
  async getEngagement(actor, query = {}) {
    const artist = await this.resolveAuthorizedArtist(actor, query.artistId || null);
    const { preset, start, end } = resolveArtistDateRange(query);

    const tracksModels = await Track.findAll({
      where: { artist_id: artist.id },
      attributes: ['id', 'title', 'cover_url', 'duration', 'status', 'created_at'],
    });
    const tracks = tracksModels.map(toPlain);
    const trackIds = tracks.map((t) => t.id);

    if (trackIds.length === 0) {
      return {
        range: { preset, start: start.toISOString(), end: end.toISOString() },
        summary: {
          likes: 0,
          playlist_additions: 0,
          qualified_plays: 0,
          total_play_events: 0,
          unique_listeners: 0,
          anonymous_sessions: 0,
          average_listening_duration: 0,
          completion_rate: 0,
          skip_rate: 0,
        },
        top_engaged_tracks: [],
        metric_definitions: getDocumentedMetricDefinitions(),
      };
    }

    const [events, likes, playlistAdds] = await Promise.all([
      ListeningEvent.findAll({
        where: {
          track_id: { [Op.in]: trackIds },
          listened_at: { [Op.between]: [start, end] },
        },
        attributes: [
          'track_id',
          'user_id',
          'session_id',
          'listen_duration',
          'is_qualified_stream',
          'completed',
          'skipped',
        ],
      }),
      UserLikesTrack.findAll({
        where: {
          track_id: { [Op.in]: trackIds },
          created_at: { [Op.between]: [start, end] },
        },
        attributes: ['track_id'],
      }),
      PlaylistTrack.findAll({
        where: {
          track_id: { [Op.in]: trackIds },
          added_at: { [Op.between]: [start, end] },
        },
        attributes: ['track_id'],
      }),
    ]);

    const summary = summarizeEvents(events);
    const eventsByTrack = new Map();
    for (const ev of events) {
      if (!eventsByTrack.has(ev.track_id)) eventsByTrack.set(ev.track_id, []);
      eventsByTrack.get(ev.track_id).push(ev);
    }

    const likesByTrack = new Map();
    for (const lk of likes) {
      likesByTrack.set(lk.track_id, (likesByTrack.get(lk.track_id) || 0) + 1);
    }
    const addsByTrack = new Map();
    for (const pa of playlistAdds) {
      addsByTrack.set(pa.track_id, (addsByTrack.get(pa.track_id) || 0) + 1);
    }

    const topEngagedTracks = tracks
      .map((t) => {
        const s = summarizeEvents(eventsByTrack.get(t.id) || []);
        return {
          id: t.id,
          title: t.title,
          cover_url: t.cover_url,
          qualified_plays: s.qualified_plays,
          unique_listeners: s.unique_listeners,
          likes: likesByTrack.get(t.id) || 0,
          playlist_additions: addsByTrack.get(t.id) || 0,
          average_listening_duration: s.average_listening_duration,
          completion_rate: s.completion_rate,
          skip_rate: s.skip_rate,
        };
      })
      .sort(
        (a, b) =>
          b.qualified_plays - a.qualified_plays ||
          b.likes - a.likes ||
          b.completion_rate - a.completion_rate,
      )
      .slice(0, 10);

    return {
      range: { preset, start: start.toISOString(), end: end.toISOString() },
      summary: {
        likes: likes.length,
        playlist_additions: playlistAdds.length,
        qualified_plays: summary.qualified_plays,
        total_play_events: summary.total_plays,
        unique_listeners: summary.unique_listeners,
        anonymous_sessions: summary.anonymous_sessions,
        average_listening_duration: summary.average_listening_duration,
        completion_rate: summary.completion_rate,
        skip_rate: summary.skip_rate,
      },
      top_engaged_tracks: topEngagedTracks,
      metric_definitions: getDocumentedMetricDefinitions(),
    };
  }
}
