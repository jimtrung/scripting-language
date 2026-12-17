import { BadRequestException, ForbiddenException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { sequelize } from '../database/orm';
import {
  User,
  Artist,
  Track,
  TrackStat,
  TrackDailyAnalytics,
  ListeningEvent,
  UserLikesTrack,
  PlaylistTrack,
  UserFollowArtist,
} from '../database/models';
import {
  PlaybackAnalyticsService,
  evaluatePlaybackEvent,
  normalizePlaybackEventType,
} from '../track/playback-analytics.service';
import { AnalyticsAggregationService } from './analytics-aggregation.service';
import {
  ArtistAnalyticsService,
  buildMetricComparison,
  resolveArtistDateRange,
} from './artist-analytics.service';
import { ArtistAnalyticsController } from './artist-analytics.controller';
import { getJwtSecret, getJwtIssuer, getJwtAudience } from '../auth/jwt-auth.guard';

const ARTIST_A_USER_ID = '11111111-1111-4111-8111-111111111111';
const ARTIST_B_USER_ID = '22222222-2222-4222-8222-222222222222';
const ARTIST_A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ARTIST_B_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TRACK_A_ID = '33333333-3333-4333-8333-333333333333';
const TRACK_B_ID = '44444444-4444-4444-8444-444444444444';
const LISTENER_1_ID = '55555555-5555-4555-8555-555555555555';
const LISTENER_2_ID = '66666666-6666-4666-8666-666666666666';

function makeAuthReq(userId, role) {
  const token = jwt.sign({ sub: userId, role }, getJwtSecret(), {
    algorithm: 'HS256',
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
    expiresIn: '1h',
  });
  return { headers: { authorization: `Bearer ${token}` }, ip: '127.0.0.1' };
}

describe('Artist Song Analytics & Playback Tracking', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Playback Event Evaluation & Anti-Inflation', () => {
    it('maps PLAY_STARTED / PLAY_PROGRESS / PLAY_COMPLETED / PLAY_SKIPPED correctly', () => {
      expect(normalizePlaybackEventType('PLAY_STARTED')).toBe('play_start');
      expect(normalizePlaybackEventType('PLAY_PROGRESS')).toBe('progress');
      expect(normalizePlaybackEventType('PLAY_COMPLETED')).toBe('complete');
      expect(normalizePlaybackEventType('PLAY_SKIPPED')).toBe('skip');
    });

    it('calculates qualified plays, completion percentage, and caps inflated durations', () => {
      const shortListen = evaluatePlaybackEvent({
        eventType: 'PLAY_PROGRESS',
        listenDuration: 12,
        trackDuration: 200,
      });
      expect(shortListen.isQualifiedStream).toBe(false);
      expect(shortListen.completionPercentage).toBe(6);

      const qualified = evaluatePlaybackEvent({
        eventType: 'PLAY_PROGRESS',
        listenDuration: 35,
        trackDuration: 200,
      });
      expect(qualified.isQualifiedStream).toBe(true);
      expect(qualified.completed).toBe(false);

      const completed = evaluatePlaybackEvent({
        eventType: 'PLAY_COMPLETED',
        listenDuration: 190,
        trackDuration: 200,
      });
      expect(completed.isQualifiedStream).toBe(true);
      expect(completed.completed).toBe(true);
      expect(completed.skipped).toBe(false);

      // Anti-inflation: 99999s submitted for a 180s track is capped
      const inflated = evaluatePlaybackEvent({
        eventType: 'PLAY_PROGRESS',
        listenDuration: 99999,
        trackDuration: 180,
      });
      expect(inflated.listenDuration).toBeLessThanOrEqual(203);
      expect(inflated.completionPercentage).toBe(100);
    });

    it('deduplicates repeated events from the same playback session so play_count increments once', async () => {
      const service = new PlaybackAnalyticsService();
      const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
      jest.spyOn(Track, 'findByPk').mockResolvedValue({ id: TRACK_A_ID, duration: 180 });

      let storedEvent = null;
      jest.spyOn(ListeningEvent, 'findOne').mockImplementation(async () => storedEvent);
      jest.spyOn(ListeningEvent, 'create').mockImplementation(async (payload) => {
        storedEvent = {
          id: 'ev-1',
          ...payload,
          update: jest.fn().mockImplementation(async (patch) => {
            Object.assign(storedEvent, patch);
            return storedEvent;
          }),
        };
        return storedEvent;
      });

      const incrementSpy = jest.fn().mockResolvedValue(true);
      jest.spyOn(TrackStat, 'findOrCreate').mockResolvedValue([
        {
          track_id: TRACK_A_ID,
          play_count: 1,
          last_played_at: new Date(),
          increment: incrementSpy,
          update: jest.fn().mockResolvedValue(true),
        },
        true,
      ]);

      // 1st heartbeat at 35s -> newly qualified
      const first = await service.recordPlaybackEvent({
        userId: LISTENER_1_ID,
        trackId: TRACK_A_ID,
        sessionId: 'sess-xyz',
        playIndex: 0,
        eventType: 'PLAY_PROGRESS',
        listenDuration: 35,
        trackDuration: 180,
      });
      expect(first.qualified_stream).toBe(true);
      expect(first.newly_qualified).toBe(true);

      // 2nd heartbeat in same session at 160s -> already qualified, no double increment
      const second = await service.recordPlaybackEvent({
        userId: LISTENER_1_ID,
        trackId: TRACK_A_ID,
        sessionId: 'sess-xyz',
        playIndex: 0,
        eventType: 'PLAY_COMPLETED',
        listenDuration: 160,
        trackDuration: 180,
      });
      expect(second.qualified_stream).toBe(true);
      expect(second.newly_qualified).toBe(false);
      expect(second.completed).toBe(true);
      expect(incrementSpy).not.toHaveBeenCalled();
    });
  });

  describe('Daily Aggregation Idempotency', () => {
    it('aggregates raw events, likes, and playlist additions idempotently into TrackDailyAnalytics', async () => {
      const agg = new AnalyticsAggregationService();
      const day = new Date('2026-12-10T10:00:00Z');

      jest.spyOn(ListeningEvent, 'findAll').mockResolvedValue([
        {
          track_id: TRACK_A_ID,
          user_id: LISTENER_1_ID,
          session_id: 's1',
          listened_at: day,
          listen_duration: 120,
          is_qualified_stream: true,
          completed: true,
          skipped: false,
        },
        {
          track_id: TRACK_A_ID,
          user_id: null,
          session_id: 'anon-1',
          listened_at: day,
          listen_duration: 15,
          is_qualified_stream: false,
          completed: false,
          skipped: true,
        },
      ]);
      jest.spyOn(UserLikesTrack, 'findAll').mockResolvedValue([
        { track_id: TRACK_A_ID, created_at: day },
      ]);
      jest.spyOn(PlaylistTrack, 'findAll').mockResolvedValue([
        { track_id: TRACK_A_ID, added_at: day },
      ]);

      const updateSpy = jest.fn().mockResolvedValue(true);
      const findOrCreateSpy = jest
        .spyOn(TrackDailyAnalytics, 'findOrCreate')
        .mockResolvedValueOnce([{ update: updateSpy }, true])
        .mockResolvedValueOnce([{ update: updateSpy }, false]);

      const run1 = await agg.aggregateDateRange('2026-12-10', '2026-12-10');
      const run2 = await agg.aggregateDateRange('2026-12-10', '2026-12-10');

      expect(run1.bucketsProcessed).toBe(1);
      expect(run2.bucketsProcessed).toBe(1);
      expect(findOrCreateSpy).toHaveBeenCalledTimes(2);
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          total_plays: 2,
          qualified_plays: 1,
          unique_listeners: 1,
          anonymous_sessions: 1,
          total_listening_time: 135,
          likes: 1,
          playlist_additions: 1,
          completed_plays: 1,
          skipped_plays: 1,
        }),
      );
    });
  });

  describe('Artist Ownership Authorization & Security (Zero Cross-Artist Leakage)', () => {
    it('blocks Artist A from accessing Artist B track analytics or dashboard via manipulated IDs', async () => {
      const service = new ArtistAnalyticsService();

      jest.spyOn(Track, 'findByPk').mockResolvedValue({
        id: TRACK_B_ID,
        artist_id: ARTIST_B_ID,
        title: 'Other Artist Track',
      });
      jest.spyOn(Artist, 'findOne').mockResolvedValue({
        id: ARTIST_A_ID,
        user_id: ARTIST_A_USER_ID,
        name: 'Artist A',
      });

      // Swapping trackId to Artist B's track must throw 403 Forbidden
      await expect(
        service.getTrackAnalytics({ userId: ARTIST_A_USER_ID, role: 'artist' }, TRACK_B_ID),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getTrackTimeline({ userId: ARTIST_A_USER_ID, role: 'artist' }, TRACK_B_ID),
      ).rejects.toThrow(ForbiddenException);

      // Passing artistId query param belonging to Artist B must throw 403 Forbidden
      await expect(
        service.getOverview(
          { userId: ARTIST_A_USER_ID, role: 'artist' },
          { artistId: ARTIST_B_ID },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects listener role from calling artist analytics endpoints', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({ role: 'listener' });
      const ctrl = new ArtistAnalyticsController(new ArtistAnalyticsService());
      const req = makeAuthReq(LISTENER_1_ID, 'listener');
      await expect(ctrl.getOverview({}, req)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Date-Range Filtering, Historical Comparisons & Unique Listeners', () => {
    it('validates range presets and custom date range bounds', () => {
      expect(resolveArtistDateRange({ range: '7d' }).granularity).toBe('day');
      expect(resolveArtistDateRange({ range: '90d' }).granularity).toBe('week');
      expect(resolveArtistDateRange({ range: '12m' }).granularity).toBe('month');
      expect(() => resolveArtistDateRange({ range: 'bad' })).toThrow(BadRequestException);
      expect(() =>
        resolveArtistDateRange({ range: 'custom', startDate: '2026-12-10', endDate: '2026-12-01' }),
      ).toThrow(BadRequestException);
    });

    it('computes honest historical comparisons without fake growth when baseline is 0', () => {
      expect(buildMetricComparison(120, 100)).toEqual({
        value: 120,
        previous: 100,
        change_percent: 20,
        has_comparison: true,
        trend: 'up',
      });
      expect(buildMetricComparison(50, 0)).toEqual({
        value: 50,
        previous: 0,
        change_percent: null,
        has_comparison: false,
        trend: 'up',
      });
    });

    it('separates authenticated unique listeners from anonymous sessions and exposes no listener PII', async () => {
      const service = new ArtistAnalyticsService();
      jest.spyOn(Artist, 'findOne').mockResolvedValue({
        id: ARTIST_A_ID,
        user_id: ARTIST_A_USER_ID,
        name: 'Artist A',
      });
      jest.spyOn(Track, 'findAll').mockResolvedValue([
        { id: TRACK_A_ID, title: 'My Song', status: 'published', stats: { play_count: 5 } },
      ]);
      jest.spyOn(UserFollowArtist, 'count').mockResolvedValue(12);
      const now = new Date();
      jest.spyOn(ListeningEvent, 'findAll').mockResolvedValue([
        {
          track_id: TRACK_A_ID,
          user_id: LISTENER_1_ID,
          session_id: 's1',
          listened_at: now,
          listen_duration: 180,
          is_qualified_stream: true,
          completed: true,
          skipped: false,
        },
        {
          track_id: TRACK_A_ID,
          user_id: LISTENER_1_ID, // same user again -> still 1 unique listener
          session_id: 's2',
          listened_at: now,
          listen_duration: 90,
          is_qualified_stream: true,
          completed: false,
          skipped: false,
        },
        {
          track_id: TRACK_A_ID,
          user_id: LISTENER_2_ID,
          session_id: 's3',
          listened_at: now,
          listen_duration: 100,
          is_qualified_stream: true,
          completed: true,
          skipped: false,
        },
        {
          track_id: TRACK_A_ID,
          user_id: null,
          session_id: 'anon-sess-1',
          listened_at: now,
          listen_duration: 45,
          is_qualified_stream: true,
          completed: false,
          skipped: false,
        },
      ]);
      jest.spyOn(UserLikesTrack, 'findAll').mockResolvedValue([]);
      jest.spyOn(PlaylistTrack, 'findAll').mockResolvedValue([]);

      const overview = await service.getOverview(
        { userId: ARTIST_A_USER_ID, role: 'artist' },
        { range: '30d' },
      );

      expect(overview.kpis.unique_listeners.value).toBe(2);
      expect(overview.kpis.anonymous_sessions).toBe(1);
      expect(overview.kpis.qualified_plays.value).toBe(4);
      expect(JSON.stringify(overview)).not.toContain(LISTENER_1_ID);
      expect(JSON.stringify(overview)).not.toContain(LISTENER_2_ID);
    });
  });
});
