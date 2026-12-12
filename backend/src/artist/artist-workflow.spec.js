import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import { ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';

const mockQuery = jest.fn();
const mockWithTransaction = jest.fn();

jest.mock('../database/pool', () => ({
  query: (...args) => mockQuery(...args),
  withTransaction: (...args) => mockWithTransaction(...args),
  isUuid: (val) =>
    typeof val === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val),
}));

jest.mock('./artist-image', () => ({
  resolveArtistAvatar: jest.fn(async () => 'https://example.com/avatar.jpg'),
  resolveStoredAvatar: jest.fn((_name, url) => url || 'https://example.com/avatar.jpg'),
  uploadArtistAvatar: jest.fn(async (_id, url) => url),
}));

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
    jest.clearAllMocks();
    artistService = new ArtistService();
    artistController = new ArtistController(artistService, {
      processAndUpload: jest.fn(),
      deleteVariantsByUrl: jest.fn(async () => {}),
    });
    adminService = new AdminService();
    adminController = new AdminController(adminService);
  });

  it('rejects application if user is already an artist', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: USER_ID, username: 'luna', role: 'artist' }],
    });

    await expect(
      artistService.submitApplication(USER_ID, { stage_name: 'Luna Waves' }),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks admin and moderator accounts from applying to become an artist', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: ADMIN_ID, username: 'admin', role: 'admin' }],
    });
    await expect(
      artistService.submitApplication(ADMIN_ID, { stage_name: 'Admin Beats' }),
    ).rejects.toThrow(ForbiddenException);

    mockQuery.mockResolvedValueOnce({
      rows: [{ id: MOD_ID, username: 'mod', role: 'moderator' }],
    });
    await expect(
      artistService.submitApplication(MOD_ID, { stage_name: 'Mod Beats' }),
    ).rejects.toThrow(ForbiddenException);

    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'admin' }] });
    await expect(
      artistController.submitApplication(
        { stage_name: 'Admin Beats' },
        makeAuthReq(ADMIN_ID, 'admin'),
      ),
    ).rejects.toThrow(ForbiddenException);

    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'moderator' }] });
    await expect(
      artistController.getMyApplication(makeAuthReq(MOD_ID, 'moderator')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects application if user already has a pending request', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: USER_ID, username: 'luna', role: 'listener' }],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: APP_ID }] });

    await expect(
      artistService.submitApplication(USER_ID, { stage_name: 'Luna Waves' }),
    ).rejects.toThrow(ConflictException);
  });

  it('validates stage name length and portfolio URL', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: USER_ID, username: 'luna', role: 'listener' }],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    await expect(
      artistService.submitApplication(USER_ID, { stage_name: 'A' }),
    ).rejects.toThrow(BadRequestException);

    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: USER_ID, username: 'luna', role: 'listener' }],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    await expect(
      artistService.submitApplication(USER_ID, {
        stage_name: 'Luna Waves',
        portfolio_url: 'javascript:alert(1)',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('submits a valid artist application with pending status', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: USER_ID, username: 'luna', role: 'listener' }],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: APP_ID,
            user_id: USER_ID,
            stage_name: 'Luna Waves',
            genre: 'Indie',
            bio: 'Dream pop producer',
            status: 'pending',
          },
        ],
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
    // Listener blocked
    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'listener' }] });
    await expect(
      adminController.getArtistApplications('pending', makeAuthReq(USER_ID, 'listener')),
    ).rejects.toThrow(ForbiddenException);

    // Moderator allowed
    mockQuery
      .mockResolvedValueOnce({ rows: [{ role: 'moderator' }] })
      .mockResolvedValueOnce({ rows: [] });
    const modList = await adminController.getArtistApplications(
      'pending',
      makeAuthReq(MOD_ID, 'moderator'),
    );
    expect(modList).toEqual([]);

    // Admin allowed
    mockQuery
      .mockResolvedValueOnce({ rows: [{ role: 'admin' }] })
      .mockResolvedValueOnce({ rows: [] });
    const adminList = await adminController.getArtistApplications(
      'pending',
      makeAuthReq(ADMIN_ID, 'admin'),
    );
    expect(adminList).toEqual([]);
  });

  it('promotes listener role to artist and creates artist record on approval', async () => {
    const mockClient = {
      query: jest
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              id: APP_ID,
              user_id: USER_ID,
              stage_name: 'Luna Waves',
              bio: 'Dream pop producer',
              genre: 'Indie',
              avatar_url: null,
              profile_avatar_url: null,
              status: 'pending',
              current_role: 'listener',
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [{ id: APP_ID, status: 'approved', reviewer_id: MOD_ID }],
        })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: ARTIST_ID,
              user_id: USER_ID,
              name: 'Luna Waves',
              is_verified: true,
            },
          ],
        }),
    };

    mockWithTransaction.mockImplementation(async (work) => work(mockClient));

    const res = await adminService.reviewArtistApplication(APP_ID, MOD_ID, {
      action: 'approve',
      review_notes: 'Great demos!',
    });

    expect(res.application.status).toBe('approved');
    expect(res.artist.name).toBe('Luna Waves');
    expect(res.artist.is_verified).toBe(true);
    expect(mockClient.query.mock.calls[2][0]).toContain(
      "SET role = CASE WHEN role = 'listener' THEN 'artist'::role_type",
    );
  });

  it('blocks listeners from accessing Artist Studio stats endpoint', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'listener' }] });

    await expect(
      artistController.getStats(makeAuthReq(USER_ID, 'listener')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns aggregated stats for an approved artist', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: ARTIST_ID,
            user_id: USER_ID,
            name: 'Luna Waves',
            avatar_url: null,
            bio: 'Dream pop',
            genre: 'Indie',
            is_verified: true,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ count: 42 }] })
      .mockResolvedValueOnce({ rows: [{ count: 3 }] })
      .mockResolvedValueOnce({ rows: [{ count: 2 }] })
      .mockResolvedValueOnce({ rows: [{ total_plays: 1250, total_likes: 88 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'track-1',
            title: 'Midnight Echoes',
            play_count: 900,
            likes_count: 50,
            duration: 210,
            is_premium_only: false,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'fan-1', username: 'aretha', name: 'Aretha', followed_at: new Date() }],
      })
      .mockResolvedValueOnce({ rows: [{ month: 'Dec', plays: 900 }] });

    const stats = await artistService.getArtistStats(USER_ID);
    expect(stats.followers_count).toBe(42);
    expect(stats.tracks_count).toBe(3);
    expect(stats.playlists_count).toBe(2);
    expect(stats.total_plays).toBe(1250);
    expect(stats.total_likes).toBe(88);
    expect(stats.top_tracks).toHaveLength(1);
    expect(stats.recent_followers).toHaveLength(1);
  });
});
