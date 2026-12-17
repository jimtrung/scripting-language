import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { sequelize } from '../database/orm';
import {
  Artist,
  Track,
  MusicReport,
  MusicReportAction,
  TrackModeration,
  ArtistNotification,
  AdminAuditLog,
} from '../database/models';
import { ReportingService } from './reporting.service';
import { ReportingController } from './reporting.controller';

const REPORTER_ID = '11111111-1111-4111-8111-111111111111';
const ARTIST_USER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ARTIST_USER_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const ARTIST_ID = '55555555-5555-4555-8555-555555555555';
const TRACK_ID = '66666666-6666-4666-8666-666666666666';
const REPORT_ID = '77777777-7777-4777-8777-777777777777';

describe('Music Reporting & Content Moderation System', () => {
  let service;
  let controller;

  beforeEach(() => {
    jest.restoreAllMocks();
    service = new ReportingService();
    controller = new ReportingController(service);
  });

  describe('User Report Submission', () => {
    it('submits a valid report and does NOT automatically disable or remove the track', async () => {
      const trackUpdateSpy = jest.fn();
      jest.spyOn(Track, 'findByPk').mockResolvedValue({
        id: TRACK_ID,
        title: 'Sunset Loop',
        status: 'published',
        artist: { id: ARTIST_ID, user_id: ARTIST_USER_ID, name: 'Luna' },
        update: trackUpdateSpy,
      });
      jest.spyOn(MusicReport, 'findOne').mockResolvedValue(null);
      const createSpy = jest.spyOn(MusicReport, 'create').mockResolvedValue({
        id: REPORT_ID,
        track_id: TRACK_ID,
        reporter_id: REPORTER_ID,
        category: 'BROKEN_AUDIO',
        description: 'Audio stops at 0:45',
        rights_claim_info: {},
        status: 'PENDING',
        created_at: new Date(),
      });

      const res = await service.submitReport(REPORTER_ID, TRACK_ID, {
        category: 'BROKEN_AUDIO',
        description: 'Audio stops at 0:45',
      });

      expect(res.id).toBe(REPORT_ID);
      expect(res.status).toBe('PENDING');
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          track_id: TRACK_ID,
          reporter_id: REPORTER_ID,
          category: 'BROKEN_AUDIO',
          status: 'PENDING',
        }),
      );
      expect(trackUpdateSpy).not.toHaveBeenCalled();
    });

    it('requires rights ownership info for copyright reports', async () => {
      jest.spyOn(Track, 'findByPk').mockResolvedValue({ id: TRACK_ID, title: 'Song' });
      jest.spyOn(MusicReport, 'findOne').mockResolvedValue(null);

      await expect(
        service.submitReport(REPORTER_ID, TRACK_ID, {
          category: 'COPYRIGHT_INFRINGEMENT',
          description: 'This is my song',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid or nonexistent track IDs', async () => {
      await expect(
        service.submitReport(REPORTER_ID, 'not-a-uuid', { category: 'BROKEN_AUDIO' }),
      ).rejects.toThrow(NotFoundException);

      jest.spyOn(Track, 'findByPk').mockResolvedValue(null);
      await expect(
        service.submitReport(REPORTER_ID, TRACK_ID, { category: 'BROKEN_AUDIO' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('prevents duplicate open reports from the same user for the same track', async () => {
      jest.spyOn(Track, 'findByPk').mockResolvedValue({ id: TRACK_ID, title: 'Song' });
      jest.spyOn(MusicReport, 'findOne').mockResolvedValue({
        id: REPORT_ID,
        status: 'PENDING',
      });

      await expect(
        service.submitReport(REPORTER_ID, TRACK_ID, { category: 'DUPLICATE_TRACK' }),
      ).rejects.toThrow(ConflictException);
    });

    it('blocks unauthenticated access on controller endpoints', async () => {
      const unauthReq = { headers: {}, cookies: {} };
      await expect(
        controller.submitTrackReport(unauthReq, TRACK_ID, { category: 'BROKEN_AUDIO' }),
      ).rejects.toThrow(UnauthorizedException);
      await expect(controller.listAdminReports(unauthReq, {})).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('Admin Moderation, Track Disabling/Restoration, Audit Logs & Artist Notifications', () => {
    it('disables a track transactionally, records audit log, and notifies artist without reporter identity', async () => {
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb({ id: 'tx-1' }));

      const trackUpdateSpy = jest.fn().mockResolvedValue(true);
      const reportUpdateSpy = jest.fn().mockResolvedValue(true);
      jest.spyOn(MusicReport, 'findByPk').mockResolvedValue({
        id: REPORT_ID,
        track_id: TRACK_ID,
        reporter_id: REPORTER_ID,
        status: 'PENDING',
        track: {
          id: TRACK_ID,
          title: 'Sunset Loop',
          status: 'published',
          artist: { id: ARTIST_ID, user_id: ARTIST_USER_ID, name: 'Luna' },
          update: trackUpdateSpy,
        },
        update: reportUpdateSpy,
      });

      jest.spyOn(TrackModeration, 'findOne').mockResolvedValue(null);
      const modCreateSpy = jest
        .spyOn(TrackModeration, 'create')
        .mockResolvedValue({ id: 'mod-1' });
      const actionCreateSpy = jest
        .spyOn(MusicReportAction, 'create')
        .mockResolvedValue({ id: 'act-1' });
      const auditCreateSpy = jest
        .spyOn(AdminAuditLog, 'create')
        .mockResolvedValue({ id: 'audit-1' });
      const notifCreateSpy = jest
        .spyOn(ArtistNotification, 'create')
        .mockResolvedValue({ id: 'notif-1' });

      const res = await service.executeModerationAction(
        { userId: ADMIN_ID, role: 'admin' },
        REPORT_ID,
        {
          actionType: 'DISABLE_TRACK',
          reason: 'Pending copyright verification',
          internalNote: 'Confidential internal admin note',
        },
        '127.0.0.1',
      );

      expect(res.trackStatus).toBe('hidden');
      expect(trackUpdateSpy).toHaveBeenCalledWith({ status: 'hidden' }, expect.any(Object));
      expect(modCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          track_id: TRACK_ID,
          moderation_status: 'DISABLED',
          disabled_by: ADMIN_ID,
        }),
        expect.any(Object),
      );
      expect(actionCreateSpy).toHaveBeenCalled();
      expect(auditCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actor_id: ADMIN_ID,
          action: 'MUSIC_MODERATION_DISABLE_TRACK',
          target_id: TRACK_ID,
        }),
        expect.any(Object),
      );
      expect(notifCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          artist_id: ARTIST_ID,
          user_id: ARTIST_USER_ID,
          notification_type: 'TRACK_DISABLED',
        }),
        expect.any(Object),
      );
      // Ensure internal note and reporter ID are NEVER leaked in artist notification message
      const notifPayload = notifCreateSpy.mock.calls[0][0];
      expect(notifPayload.message).not.toContain('Confidential internal admin note');
      expect(notifPayload.message).not.toContain(REPORTER_ID);
    });

    it('restores a previously disabled track and notifies the artist', async () => {
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb({ id: 'tx-2' }));

      const trackUpdateSpy = jest.fn().mockResolvedValue(true);
      const modUpdateSpy = jest.fn().mockResolvedValue(true);
      jest.spyOn(MusicReport, 'findByPk').mockResolvedValue({
        id: REPORT_ID,
        track_id: TRACK_ID,
        status: 'UNDER_REVIEW',
        track: {
          id: TRACK_ID,
          title: 'Sunset Loop',
          status: 'hidden',
          artist: { id: ARTIST_ID, user_id: ARTIST_USER_ID, name: 'Luna' },
          update: trackUpdateSpy,
        },
        update: jest.fn().mockResolvedValue(true),
      });
      jest.spyOn(TrackModeration, 'findOne').mockResolvedValue({
        id: 'mod-1',
        update: modUpdateSpy,
      });
      jest.spyOn(MusicReportAction, 'create').mockResolvedValue({});
      jest.spyOn(AdminAuditLog, 'create').mockResolvedValue({});
      const notifSpy = jest.spyOn(ArtistNotification, 'create').mockResolvedValue({});

      const res = await service.executeModerationAction(
        { userId: ADMIN_ID, role: 'admin' },
        REPORT_ID,
        { actionType: 'RESTORE_TRACK', reason: 'Rights verified' },
      );

      expect(res.trackStatus).toBe('published');
      expect(res.status).toBe('RESOLVED');
      expect(trackUpdateSpy).toHaveBeenCalledWith({ status: 'published' }, expect.any(Object));
      expect(modUpdateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          moderation_status: 'ACTIVE',
          restored_by: ADMIN_ID,
        }),
        expect.any(Object),
      );
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({ notification_type: 'TRACK_RESTORED' }),
        expect.any(Object),
      );
    });

    it('prevents artists from accessing another artist\'s moderation report (IDOR protection) and strips reporter/internal notes', async () => {
      jest.spyOn(Artist, 'findOne').mockResolvedValue({
        id: 'other-artist-id',
        name: 'Other Artist',
      });
      jest.spyOn(MusicReport, 'findByPk').mockResolvedValue({
        id: REPORT_ID,
        track_id: TRACK_ID,
        track: { id: TRACK_ID, artist_id: ARTIST_ID, title: 'Sunset Loop' },
        actions: [],
      });

      await expect(
        service.getArtistReportDetail(OTHER_ARTIST_USER_ID, REPORT_ID),
      ).rejects.toThrow(ForbiddenException);

      // Owner artist gets sanitized view without reporter or internal notes
      jest.spyOn(Artist, 'findOne').mockResolvedValue({ id: ARTIST_ID, name: 'Luna' });
      jest.spyOn(MusicReport, 'findByPk').mockResolvedValue({
        id: REPORT_ID,
        track_id: TRACK_ID,
        category: 'BROKEN_AUDIO',
        status: 'UNDER_REVIEW',
        track: { id: TRACK_ID, artist_id: ARTIST_ID, title: 'Sunset Loop', status: 'published' },
        actions: [
          { id: 'a1', action_type: 'INTERNAL_NOTE', internal_note: 'Secret note', artist_message: null, created_at: new Date() },
          { id: 'a2', action_type: 'REQUEST_INFO', new_status: 'UNDER_REVIEW', artist_message: 'Please re-upload audio', created_at: new Date() },
        ],
      });

      const artistView = await service.getArtistReportDetail(ARTIST_USER_ID, REPORT_ID);
      expect(artistView.reporter).toBeUndefined();
      expect(artistView.updates).toHaveLength(1);
      expect(artistView.updates[0].message).toBe('Please re-upload audio');
    });
  });
});
