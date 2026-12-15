import jwt from 'jsonwebtoken';
import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { sequelize } from '../database/orm';
import {
  User,
  Track,
  TrackStat,
  Playlist,
  ListeningEvent,
  AdminAuditLog,
} from '../database/models';
import { AdminController } from './admin.controller';
import {
  AdminAnalyticsService,
  resolveDateRange,
  parsePagination,
  computeDelta,
  computeCumulativeDelta,
} from './admin-analytics.service';
import {
  PlaybackAnalyticsService,
  evaluatePlaybackEvent,
} from '../track/playback-analytics.service';
import { getJwtSecret, getJwtIssuer, getJwtAudience } from '../auth/jwt-auth.guard';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const LISTENER_ID = '22222222-2222-4222-8222-222222222222';
const TRACK_ID = '33333333-3333-4333-8333-333333333333';
const PLAYLIST_ID = '44444444-4444-4444-8444-444444444444';

function makeAuthReq(userId, role) {
  const token = jwt.sign({ sub: userId, role }, getJwtSecret(), {
    algorithm: 'HS256',
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
    expiresIn: '1h',
  });
  return { headers: { authorization: `Bearer ${token}` }, ip: '127.0.0.1' };
}

describe('Admin Music Analytics & Content Management', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('RBAC Authorization', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const ctrl = new AdminController({}, new AdminAnalyticsService());
      await expect(ctrl.getAnalyticsOverview({}, { headers: {} })).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(ctrl.getTracksAnalytics({}, { headers: {} })).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(ctrl.getAuditLogs({}, { headers: {} })).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rejects non-admin roles with 403', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({ role: 'listener' });
      const ctrl = new AdminController({}, new AdminAnalyticsService());
      const req = makeAuthReq(LISTENER_ID, 'listener');

      await expect(ctrl.getAnalyticsOverview({}, req)).rejects.toThrow(ForbiddenException);
      await expect(ctrl.getAnalyticsStreams({}, req)).rejects.toThrow(ForbiddenException);
      await expect(ctrl.getAnalyticsListeners({}, req)).rejects.toThrow(ForbiddenException);
      await expect(ctrl.getPlaylistsAnalytics({}, req)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Date Range, Pagination & Delta Calculations', () => {
    it('validates date range presets and custom bounds', () => {
      expect(resolveDateRange({ range: '7d' }).granularity).toBe('day');
      expect(resolveDateRange({ range: '90d' }).granularity).toBe('week');
      expect(resolveDateRange({ range: '12m' }).granularity).toBe('month');

      expect(() => resolveDateRange({ range: 'invalid' })).toThrow(BadRequestException);
      expect(() => resolveDateRange({ range: 'custom' })).toThrow(BadRequestException);
      expect(() =>
        resolveDateRange({
          range: 'custom',
          startDate: '2026-05-10',
          endDate: '2026-05-01',
        }),
      ).toThrow(BadRequestException);
    });

    it('validates pagination bounds', () => {
      expect(parsePagination({ page: 2, limit: 25 })).toEqual({
        page: 2,
        limit: 25,
        offset: 25,
      });
      expect(() => parsePagination({ page: 0, limit: 20 })).toThrow(BadRequestException);
      expect(() => parsePagination({ page: 1, limit: 500 })).toThrow(BadRequestException);
    });

    it('computes accurate period deltas', () => {
      expect(computeDelta(150, 100)).toEqual({
        value: 150,
        previous: 100,
        change_percent: 50,
        trend: 'up',
      });
      expect(computeDelta(50, 100)).toEqual({
        value: 50,
        previous: 100,
        change_percent: -50,
        trend: 'down',
      });
      expect(computeDelta(0, 0)).toEqual({
        value: 0,
        previous: 0,
        change_percent: 0,
        trend: 'flat',
      });
    });

    it('computes accurate cumulative total growth percentages', () => {
      expect(computeCumulativeDelta(10, 2)).toEqual({
        total: 10,
        value: 2,
        previous: 8,
        change_percent: 25,
        trend: 'up',
      });
      expect(computeCumulativeDelta(10, 0)).toEqual({
        total: 10,
        value: 0,
        previous: 10,
        change_percent: 0,
        trend: 'flat',
      });
      expect(computeCumulativeDelta(5, 5)).toEqual({
        total: 5,
        value: 5,
        previous: 0,
        change_percent: 100,
        trend: 'up',
      });
      expect(computeCumulativeDelta(224, 223)).toEqual({
        total: 224,
        value: 223,
        previous: 1,
        change_percent: 999,
        trend: 'up',
      });
    });
  });

  describe('Playback Event Evaluation & Stream Deduplication', () => {
    it('evaluates qualified streams, completions, and skips consistently', () => {
      expect(
        evaluatePlaybackEvent({ eventType: 'progress', listenDuration: 15, trackDuration: 200 }),
      ).toMatchObject({ isQualifiedStream: false, completed: false, skipped: false });

      expect(
        evaluatePlaybackEvent({ eventType: 'skip', listenDuration: 12, trackDuration: 200 }),
      ).toMatchObject({ isQualifiedStream: false, completed: false, skipped: true });

      expect(
        evaluatePlaybackEvent({ eventType: 'progress', listenDuration: 35, trackDuration: 200 }),
      ).toMatchObject({ isQualifiedStream: true, completed: false, skipped: false });

      expect(
        evaluatePlaybackEvent({ eventType: 'progress', listenDuration: 165, trackDuration: 200 }),
      ).toMatchObject({ isQualifiedStream: true, completed: true, skipped: false });

      expect(
        evaluatePlaybackEvent({ eventType: 'progress', listenDuration: 15, trackDuration: 30 }),
      ).toMatchObject({ isQualifiedStream: true });
    });

    it('deduplicates repeated events for the same session/track/playIndex without double-incrementing play_count', async () => {
      const svc = new PlaybackAnalyticsService();
      const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));
      jest.spyOn(Track, 'findByPk').mockResolvedValue({ id: TRACK_ID, duration: 200 });

      // First qualified heartbeat: no existing row -> creates ListeningEvent + increments TrackStat
      jest.spyOn(ListeningEvent, 'findOne').mockResolvedValueOnce(null);
      jest.spyOn(ListeningEvent, 'create').mockResolvedValueOnce({
        id: 'ev-1',
        is_qualified_stream: true,
        completed: false,
        skipped: false,
        listen_duration: 32,
      });
      const statFindOrCreateSpy = jest
        .spyOn(TrackStat, 'findOrCreate')
        .mockResolvedValueOnce([{ play_count: 1 }, true]);

      const first = await svc.recordPlaybackEvent({
        userId: LISTENER_ID,
        trackId: TRACK_ID,
        sessionId: 'sess-abc',
        playIndex: 1,
        eventType: 'stream_qualified',
        listenDuration: 32,
        trackDuration: 200,
      });
      expect(first.qualified_stream).toBe(true);
      expect(first.newly_qualified).toBe(true);
      expect(statFindOrCreateSpy).toHaveBeenCalledTimes(1);

      // Second heartbeat for same play: existing row already qualified -> NO extra TrackStat increment
      const existingEvent = {
        id: 'ev-1',
        is_qualified_stream: true,
        completed: false,
        skipped: false,
        listen_duration: 32,
        track_duration: 200,
        update: jest.fn(async (patch) => ({ ...existingEvent, ...patch })),
      };
      jest.spyOn(ListeningEvent, 'findOne').mockResolvedValueOnce(existingEvent);
      statFindOrCreateSpy.mockClear();

      const second = await svc.recordPlaybackEvent({
        userId: LISTENER_ID,
        trackId: TRACK_ID,
        sessionId: 'sess-abc',
        playIndex: 1,
        eventType: 'complete',
        listenDuration: 190,
        trackDuration: 200,
      });
      expect(second.completed).toBe(true);
      expect(second.newly_qualified).toBe(false);
      expect(statFindOrCreateSpy).not.toHaveBeenCalled();
    });
  });

  describe('Private Playlist Privacy & Content Moderation Audit', () => {
    it('restricts private playlist track list when inspected by non-owner admin', async () => {
      const svc = new AdminAnalyticsService();
      jest.spyOn(Playlist, 'findByPk').mockResolvedValueOnce({
        id: PLAYLIST_ID,
        name: 'Secret Mix',
        owner_id: LISTENER_ID,
        owner: { username: 'alice' },
        is_public: false,
        status: 'active',
        created_at: new Date(),
        updated_at: new Date(),
      });
      jest.spyOn(ListeningEvent, 'findAll').mockResolvedValueOnce([
        { user_id: LISTENER_ID, is_qualified_stream: true, listen_duration: 420, listened_at: new Date() },
      ]);

      const detail = await svc.getPlaylistDetailAnalytics(PLAYLIST_ID, ADMIN_ID, {
        range: '30d',
      });
      expect(detail.privacy_restricted).toBe(true);
      expect(detail.playlist.name).toBe('[Private Playlist]');
      expect(detail.tracks).toEqual([]);
    });

    it('updates track metadata and records an audit log entry', async () => {
      const svc = new AdminAnalyticsService();
      const mockTrack = {
        id: TRACK_ID,
        title: 'Old',
        genre: 'Pop',
        status: 'published',
        is_premium_only: false,
        update: jest.fn(async (patch) => ({ ...mockTrack, ...patch })),
      };
      jest.spyOn(Track, 'findByPk').mockResolvedValueOnce(mockTrack);
      const auditSpy = jest.spyOn(AdminAuditLog, 'create').mockResolvedValueOnce({});

      const res = await svc.updateTrackMetadata(
        TRACK_ID,
        { title: 'Remastered', genre: 'Jazz', status: 'hidden' },
        { userId: ADMIN_ID, role: 'admin' },
        '127.0.0.1',
      );
      expect(res.status).toBe('hidden');
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'track_updated',
          target_type: 'track',
          target_id: TRACK_ID,
        }),
      );
    });
  });
});
