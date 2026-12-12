import jwt from 'jsonwebtoken';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

const mockQuery = jest.fn();

jest.mock('../database/pool', () => ({
  query: (...args) => mockQuery(...args),
  isUuid: (v) =>
    typeof v === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
}));

import { PlaylistController } from './playlist.controller';
import { PlaylistsController } from './playlists.controller';
import { PlaylistService } from './playlist.service';
import { OAuthService } from '../auth/oauth.service';
import { getJwtSecret, getJwtIssuer, getJwtAudience } from '../auth/jwt-auth.guard';

const OWNER_ARTIST_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ARTIST_ID = '22222222-2222-4222-8222-222222222222';
const LISTENER_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const PLAYLIST_ID = '55555555-5555-4555-8555-555555555555';
const TRACK_ID = '66666666-6666-4666-8666-666666666666';

function makeAuthReq(userId, role) {
  const token = jwt.sign(
    { sub: userId, role },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      issuer: getJwtIssuer(),
      audience: getJwtAudience(),
      expiresIn: '1h',
    },
  );
  return { headers: { authorization: `Bearer ${token}` } };
}

describe('Playlist ownership, privacy, and Google web OAuth', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  describe('Only the owner of a playlist can edit it', () => {
    const stubService = {
      update: jest.fn(async (id, data) => ({ id, ...data })),
      delete: jest.fn(async () => ({ success: true })),
      addTrack: jest.fn(async (id) => ({ id })),
      removeTrack: jest.fn(async (id) => ({ id })),
    };

    beforeEach(() => {
      stubService.update.mockClear();
      stubService.delete.mockClear();
      stubService.addTrack.mockClear();
      stubService.removeTrack.mockClear();
    });

    it('rejects a listener who does not own the playlist', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: OWNER_ARTIST_ID }] });
      const ctrl = new PlaylistController(stubService);

      await expect(
        ctrl.update(PLAYLIST_ID, { name: 'Renamed' }, makeAuthReq(LISTENER_ID, 'listener')),
      ).rejects.toThrow(ForbiddenException);
      expect(stubService.update).not.toHaveBeenCalled();
    });

    it('rejects an admin who does not own the playlist', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: OWNER_ARTIST_ID }] });
      const ctrl = new PlaylistsController(stubService);

      await expect(
        ctrl.update(PLAYLIST_ID, { name: 'Admin Edit' }, makeAuthReq(ADMIN_ID, 'admin')),
      ).rejects.toThrow(ForbiddenException);
      expect(stubService.update).not.toHaveBeenCalled();
    });

    it('rejects another artist who does not own the playlist', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: OWNER_ARTIST_ID }] });
      const ctrl = new PlaylistController(stubService);

      await expect(
        ctrl.addTrack(
          PLAYLIST_ID,
          { track_id: TRACK_ID },
          makeAuthReq(OTHER_ARTIST_ID, 'artist'),
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(stubService.addTrack).not.toHaveBeenCalled();
    });

    it('allows the owner (artist or listener) to edit their own playlist', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ owner_id: OWNER_ARTIST_ID }] })
        .mockResolvedValueOnce({ rows: [{ owner_id: LISTENER_ID }] });
      const ctrl = new PlaylistController(stubService);

      const artistRes = await ctrl.update(
        PLAYLIST_ID,
        { name: 'Updated Mix' },
        makeAuthReq(OWNER_ARTIST_ID, 'artist'),
      );
      expect(artistRes).toEqual({ id: PLAYLIST_ID, name: 'Updated Mix' });

      const listenerRes = await ctrl.addTrack(
        PLAYLIST_ID,
        { track_id: TRACK_ID },
        makeAuthReq(LISTENER_ID, 'listener'),
      );
      expect(listenerRes).toEqual({ id: PLAYLIST_ID });
    });
  });

  describe('Private playlists are only visible to the owner', () => {
    const privateRow = {
      id: PLAYLIST_ID,
      owner_id: OWNER_ARTIST_ID,
      owner_name: 'luna',
      name: 'Secret Drafts',
      is_public: false,
      created_at: new Date(),
      updated_at: new Date(),
    };

    const publicRow = {
      ...privateRow,
      name: 'Public Mix',
      is_public: true,
    };

    it('hides a private playlist from unauthenticated users', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [privateRow] });
      const service = new PlaylistService();
      const ctrl = new PlaylistController(service);

      await expect(ctrl.findById(PLAYLIST_ID, { headers: {} })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('hides a private playlist from other authenticated users (including admins)', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [privateRow] });
      const service = new PlaylistService();
      const ctrl = new PlaylistsController(service);

      await expect(
        ctrl.findById(PLAYLIST_ID, makeAuthReq(ADMIN_ID, 'admin')),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns a private playlist to its owner', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [privateRow] })
        .mockResolvedValueOnce({ rows: [] });
      const service = new PlaylistService();
      const ctrl = new PlaylistController(service);

      const res = await ctrl.findById(
        PLAYLIST_ID,
        makeAuthReq(OWNER_ARTIST_ID, 'artist'),
      );
      expect(res.id).toBe(PLAYLIST_ID);
      expect(res.is_public).toBe(false);
    });

    it('returns a public playlist to anyone', async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [publicRow] })
        .mockResolvedValueOnce({ rows: [] });
      const service = new PlaylistService();
      const ctrl = new PlaylistController(service);

      const res = await ctrl.findById(PLAYLIST_ID, { headers: {} });
      expect(res.id).toBe(PLAYLIST_ID);
      expect(res.is_public).toBe(true);
    });
  });

  describe('Google Web OAuth uses GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET', () => {
    const savedEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...savedEnv };
    });

    it('enables Google provider using GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET only', () => {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      process.env.GOOGLE_WEB_CLIENT_ID = 'legacy-id';
      process.env.GOOGLE_WEB_CLIENT_SECRET = 'legacy-secret';

      const oauth = new OAuthService();
      expect(oauth.listEnabledProviders().find((p) => p.provider === 'google')).toEqual({
        provider: 'google',
        enabled: false,
      });

      process.env.GOOGLE_CLIENT_ID = 'web-google-client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'web-google-client-secret';
      const cfg = oauth._getProviderConfig('google');
      expect(cfg.configured).toBe(true);
      expect(cfg.clientId).toBe('web-google-client-id');
      expect(cfg.clientSecret).toBe('web-google-client-secret');
      expect(oauth.listEnabledProviders().find((p) => p.provider === 'google')).toEqual({
        provider: 'google',
        enabled: true,
      });
    });
  });
});
