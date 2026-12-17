import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import { ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';

jest.mock('./artist-image', () => ({
  resolveArtistAvatar: jest.fn(async () => 'https://example.com/avatar.jpg'),
  resolveStoredAvatar: jest.fn((_name, url) => url || 'https://example.com/avatar.jpg'),
  uploadArtistAvatar: jest.fn(async (_id, url) => url),
}));

import { sequelize } from '../database/orm';
import {
  User,
  Profile,
  Artist,
  ArtistApplication,
  Track,
  Playlist,
  UserLikesTrack,
  UserFollowArtist,
  ListeningEvent,
} from '../database/models';
import { ArtistService } from './artist.service';
import { ArtistController } from './artist.controller';
import { AdminService } from '../admin/admin.service';
import { AdminController } from '../admin/admin.controller';
import { getJwtSecret, JWT_ALGORITHM } from '../auth/jwt-auth.guard';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const MOD_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';
const APP_ID = '44444444-4444-4444-8444-444444444444';
const ARTIST_ID = '55555555-5555-4555-8555-555555555555';

function makeAuthReq(userId, role) {
  const token = jwt.sign({ sub: userId, role, username: role }, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    expiresIn: '1h',
  });
  return {
    headers: { authorization: `Bearer ${token}` },
    method: 'POST',
    originalUrl: '/test',
  };
}

describe('Artist Registration, Review & Studio Workflow', () => {
  let artistService;
  let artistController;
  let adminService;
  let adminController;

  beforeEach(() => {
    artistService = new ArtistService();
    artistController = new ArtistController(artistService, {
      processAndUpload: jest.fn(),
      deleteVariantsByUrl: jest.fn(async () => {}),
    });
    adminService = new AdminService();
    adminController = new AdminController(adminService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects application if user is already an artist', async () => {
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: USER_ID,
      username: 'luna',
      role: 'artist',
    });

    await expect(
      artistService.submitApplication(USER_ID, { stage_name: 'Luna Waves' }),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks admin and moderator accounts from applying to become an artist', async () => {
    jest
      .spyOn(User, 'findByPk')
      .mockResolvedValueOnce({ id: ADMIN_ID, username: 'admin', role: 'admin' })
      .mockResolvedValueOnce({ id: MOD_ID, username: 'mod', role: 'moderator' })
      .mockResolvedValueOnce({ role: 'admin' })
      .mockResolvedValueOnce({ role: 'moderator' });

    await expect(
      artistService.submitApplication(ADMIN_ID, { stage_name: 'Admin Beats' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      artistService.submitApplication(MOD_ID, { stage_name: 'Mod Beats' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      artistController.submitApplication(
        { stage_name: 'Admin Beats' },
        makeAuthReq(ADMIN_ID, 'admin'),
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      artistController.getMyApplication(makeAuthReq(MOD_ID, 'moderator')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects application if user already has a pending request', async () => {
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: USER_ID,
      username: 'luna',
      role: 'listener',
    });
    jest.spyOn(ArtistApplication, 'findOne').mockResolvedValueOnce({ id: APP_ID });

    await expect(
      artistService.submitApplication(USER_ID, { stage_name: 'Luna Waves' }),
    ).rejects.toThrow(ConflictException);
  });

  it('validates stage name length and portfolio URL', async () => {
    jest.spyOn(User, 'findByPk').mockResolvedValue({
      id: USER_ID,
      username: 'luna',
      role: 'listener',
    });
    jest.spyOn(ArtistApplication, 'findOne').mockResolvedValue(null);

    await expect(
      artistService.submitApplication(USER_ID, { stage_name: 'A' }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      artistService.submitApplication(USER_ID, {
        stage_name: 'Luna Waves',
        portfolio_url: 'javascript:alert(1)',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('submits a valid artist application with pending status', async () => {
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({
      id: USER_ID,
      username: 'luna',
      role: 'listener',
    });
    jest.spyOn(ArtistApplication, 'findOne').mockResolvedValueOnce(null);
    jest.spyOn(ArtistApplication, 'create').mockResolvedValueOnce({
      id: APP_ID,
      user_id: USER_ID,
      stage_name: 'Luna Waves',
      genre: 'Indie',
      bio: 'Dream pop producer',
      status: 'pending',
    });

    const result = await artistService.submitApplication(USER_ID, {
      stage_name: 'Luna Waves',
      genre: 'Indie',
      bio: 'Dream pop producer',
      portfolio_url: 'https://example.com/luna',
    });

    expect(result.status).toBe('pending');
    expect(result.stage_name).toBe('Luna Waves');
  });

  it('allows moderator and admin to review applications, but blocks listeners', async () => {
    jest
      .spyOn(User, 'findByPk')
      .mockResolvedValueOnce({ role: 'listener' })
      .mockResolvedValueOnce({ role: 'moderator' })
      .mockResolvedValueOnce({ role: 'admin' });
    jest.spyOn(ArtistApplication, 'findAll').mockResolvedValue([]);

    await expect(
      adminController.getArtistApplications('pending', makeAuthReq(USER_ID, 'listener')),
    ).rejects.toThrow(ForbiddenException);

    const modList = await adminController.getArtistApplications(
      'pending',
      makeAuthReq(MOD_ID, 'moderator'),
    );
    expect(modList).toEqual([]);

    const adminList = await adminController.getArtistApplications(
      'pending',
      makeAuthReq(ADMIN_ID, 'admin'),
    );
    expect(adminList).toEqual([]);
  });

  it('promotes listener role to artist and creates artist record on approval', async () => {
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb(fakeTx));

    const mockAppInstance = {
      id: APP_ID,
      user_id: USER_ID,
      stage_name: 'Luna Waves',
      bio: 'Dream pop producer',
      genre: 'Indie',
      avatar_url: null,
      status: 'pending',
      applicant: { id: USER_ID, role: 'listener', username: 'luna', profile: { avatar_url: null } },
      get: function () {
        return this;
      },
      update: jest.fn(async (patch) => ({ ...mockAppInstance, ...patch })),
    };

    const appFindSpy = jest.spyOn(ArtistApplication, 'findByPk').mockResolvedValueOnce(mockAppInstance);
    jest.spyOn(Profile, 'findByPk').mockResolvedValueOnce({ avatar_url: null });
    const userUpdateSpy = jest.spyOn(User, 'update').mockResolvedValueOnce([1]);
    jest.spyOn(Artist, 'findOne').mockResolvedValueOnce(null);
    jest.spyOn(Artist, 'create').mockResolvedValueOnce({
      id: ARTIST_ID,
      user_id: USER_ID,
      name: 'Luna Waves',
      avatar_url: 'https://example.com/avatar.jpg',
      is_verified: true,
    });
    jest.spyOn(Profile, 'findOrCreate').mockResolvedValueOnce([{ update: jest.fn() }, true]);

    const res = await adminService.reviewArtistApplication(APP_ID, MOD_ID, {
      action: 'approve',
      review_notes: 'Great demos!',
    });

    expect(appFindSpy).toHaveBeenCalledWith(
      APP_ID,
      expect.not.objectContaining({ include: expect.anything() }),
    );

    expect(res.application.status).toBe('approved');
    expect(res.artist.name).toBe('Luna Waves');
    expect(res.artist.is_verified).toBe(true);
    expect(userUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'artist' }),
      expect.objectContaining({ where: { id: USER_ID, role: 'listener' } }),
    );
  });

  it('blocks listeners from accessing Artist Studio stats endpoint', async () => {
    jest.spyOn(User, 'findByPk').mockResolvedValueOnce({ role: 'listener' });

    await expect(
      artistController.getStats(makeAuthReq(USER_ID, 'listener')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns aggregated stats for an approved artist', async () => {
    jest.spyOn(Artist, 'findOne').mockResolvedValueOnce({
      id: ARTIST_ID,
      user_id: USER_ID,
      name: 'Luna Waves',
      avatar_url: null,
      bio: 'Dream pop',
      genre: 'Indie',
      is_verified: true,
    });
    jest.spyOn(UserFollowArtist, 'count').mockResolvedValueOnce(42);
    jest.spyOn(Track, 'findAll').mockResolvedValueOnce([
      {
        id: 'track-1',
        title: 'Midnight Echoes',
        duration: 210,
        is_premium_only: false,
        created_at: new Date(),
        stats: { play_count: 900 },
      },
      {
        id: 'track-2',
        title: 'Daylight',
        duration: 180,
        is_premium_only: false,
        created_at: new Date(),
        stats: { play_count: 350 },
      },
    ]);
    jest.spyOn(Playlist, 'count').mockResolvedValueOnce(2);
    jest.spyOn(UserFollowArtist, 'findAll').mockResolvedValueOnce([
      {
        user_id: 'fan-1',
        created_at: new Date(),
        user: { id: 'fan-1', username: 'aretha', profile: { name: 'Aretha', avatar_url: null } },
      },
    ]);
    jest.spyOn(UserLikesTrack, 'findAll').mockResolvedValueOnce(
      Array.from({ length: 50 }, () => ({ track_id: 'track-1' })).concat(
        Array.from({ length: 38 }, () => ({ track_id: 'track-2' })),
      ),
    );
    jest.spyOn(ListeningEvent, 'findAll').mockResolvedValueOnce([
      { listened_at: new Date() },
    ]);

    const stats = await artistService.getArtistStats(USER_ID);
    expect(stats.followers_count).toBe(42);
    expect(stats.tracks_count).toBe(2);
    expect(stats.playlists_count).toBe(2);
    expect(stats.total_plays).toBe(1250);
    expect(stats.total_likes).toBe(88);
    expect(stats.top_tracks).toHaveLength(2);
    expect(stats.recent_followers).toHaveLength(1);
  });
});
