import jwt from 'jsonwebtoken';
import {
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import {
  getJwtSecret,
  extractAuthPayload,
  requireAuth,
  requireRole,
  JWT_ALGORITHM,
} from '../auth/jwt-auth.guard';
import { AdminController } from '../admin/admin.controller';
import { TrackController } from '../track/track.controller';
import { StreamController } from '../track/stream.controller';
import { PlaylistController } from '../playlist/playlist.controller';
import { PlaylistsController } from '../playlist/playlists.controller';
import { ArtistController } from '../artist/artist.controller';
import { UsersController } from '../users/users.controller';
import { FavoritesController } from '../track/favorites.controller';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import {
  validateImageUpload,
  validateAudioUpload,
  isSafeMediaUrl,
  escapeHtml,
} from './file-validation';
import { createRateLimiter, resetRateLimiters } from './rate-limit';
import { sanitizeLogValue } from './security-logger';
import { AllExceptionsFilter } from './all-exceptions.filter';

const TEST_SECRET = getJwtSecret();

function makeToken(payload, opts = {}) {
  return jwt.sign(payload, TEST_SECRET, {
    algorithm: JWT_ALGORITHM,
    expiresIn: '1h',
    ...opts,
  });
}

describe('OWASP Top 10:2025 Security Regression Suite', () => {
  afterEach(() => {
    resetRateLimiters();
  });

  // -------------------------------------------------------------------------
  // A01: Broken Access Control
  // -------------------------------------------------------------------------
  describe('A01: Access Control & Authorization Guards', () => {
    it('rejects missing, invalid, or refresh tokens in requireAuth', () => {
      expect(() => requireAuth({ headers: {} })).toThrow(UnauthorizedException);
      expect(() =>
        requireAuth({ headers: { authorization: 'Bearer invalid.jwt.here' } }),
      ).toThrow(UnauthorizedException);

      const refreshJwt = makeToken({ sub: 'u-123', type: 'refresh' });
      expect(() =>
        requireAuth({ headers: { authorization: `Bearer ${refreshJwt}` } }),
      ).toThrow(UnauthorizedException);
    });

    it('rejects unsigned alg:none JWTs', () => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ sub: 'admin-id', role: 'admin' })).toString('base64url');
      const unsigned = `${header}.${payload}.`;
      expect(
        extractAuthPayload({ headers: { authorization: `Bearer ${unsigned}` } }),
      ).toBeNull();
    });

    it('blocks non-admin users from AdminController endpoints and disables stub login', async () => {
      const adminController = new AdminController({});
      const listenerToken = makeToken({ sub: 'not-a-uuid', role: 'listener' });
      const listenerReq = { headers: { authorization: `Bearer ${listenerToken}` } };

      await expect(adminController.login()).rejects.toThrow(HttpException);
      await expect(adminController.getStats({ headers: {} })).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(adminController.getUsers(listenerReq)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(adminController.deleteUser('id-1', listenerReq)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        adminController.updateUserRole('id-1', { role: 'admin' }, listenerReq),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows admin role in requireRole for non-UUID test subject', async () => {
      const adminToken = makeToken({ sub: 'admin-subject', role: 'admin' });
      const actor = await requireRole(
        { headers: { authorization: `Bearer ${adminToken}` } },
        ['admin'],
      );
      expect(actor.role).toBe('admin');
    });

    it('blocks unauthenticated mutations across Track, Playlist, Artist, Users, Messages, Favorites', async () => {
      const anonReq = { headers: {} };

      const trackCtrl = new TrackController({});
      await expect(trackCtrl.create({}, anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(trackCtrl.update('id-1', {}, anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(trackCtrl.remove('id-1', anonReq)).rejects.toThrow(UnauthorizedException);

      const plCtrl = new PlaylistController({});
      await expect(plCtrl.create({}, anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(plCtrl.update('id-1', {}, anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(plCtrl.remove('id-1', anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(plCtrl.addTrackToPlaylist({}, anonReq)).rejects.toThrow(UnauthorizedException);

      const plsCtrl = new PlaylistsController({});
      await expect(plsCtrl.create({}, anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(plsCtrl.remove('id-1', anonReq)).rejects.toThrow(UnauthorizedException);

      const artistCtrl = new ArtistController({});
      await expect(artistCtrl.login()).rejects.toThrow(HttpException);
      await expect(artistCtrl.createArtist({ name: 'X' }, anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(artistCtrl.follow('a-1', anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(artistCtrl.getProfile(anonReq)).rejects.toThrow(UnauthorizedException);

      const usersCtrl = new UsersController({});
      await expect(usersCtrl.getProfile(anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(usersCtrl.updateProfile(anonReq, {})).rejects.toThrow(UnauthorizedException);

      const favCtrl = new FavoritesController({});
      await expect(favCtrl.getFavorites(anonReq)).rejects.toThrow(UnauthorizedException);
      await expect(favCtrl.addFavorite('t-1', anonReq)).rejects.toThrow(UnauthorizedException);
    });

    it('prevents open/unsafe redirects in StreamController', async () => {
      const mockRes = () => {
        const res = {
          statusCode: 200,
          body: null,
          redirectUrl: null,
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(data) {
            this.body = data;
            return this;
          },
          redirect(url) {
            this.redirectUrl = url;
            return this;
          },
        };
        return res;
      };

      const badTrackService = {
        findById: async () => ({ audio_url: 'javascript:alert(1)' }),
      };
      const streamCtrl = new StreamController(badTrackService);
      const res1 = mockRes();
      await streamCtrl.streamTrack('track-1', res1);
      expect(res1.statusCode).toBe(HttpStatus.BAD_REQUEST);
      expect(res1.redirectUrl).toBeNull();

      const goodTrackService = {
        findById: async () => ({ audio_url: 'http://127.0.0.1:9000/musicstream/audio/t.mp3' }),
      };
      const streamCtrl2 = new StreamController(goodTrackService);
      const res2 = mockRes();
      await streamCtrl2.streamTrack('track-2', res2);
      expect(res2.redirectUrl).toBe('http://127.0.0.1:9000/musicstream/audio/t.mp3');
    });
  });

  // -------------------------------------------------------------------------
  // A02 & A04: Configuration & Cryptographic Controls
  // -------------------------------------------------------------------------
  describe('A02/A04: Secret Management & Config Hygiene', () => {
    it('fails closed in production when JWT_SECRET is missing or weak', () => {
      const prevEnv = process.env.NODE_ENV;
      const prevSecret = process.env.JWT_SECRET;
      try {
        process.env.NODE_ENV = 'production';
        process.env.JWT_SECRET = 'your-secret-key';
        expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);

        process.env.JWT_SECRET = 'short-secret';
        expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);

        process.env.JWT_SECRET = 'a'.repeat(40);
        expect(getJwtSecret()).toBe('a'.repeat(40));
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = prevSecret;
      }
    });

    it('does not leak SMTP credentials in resendVerificationEmail', async () => {
      const authCtrl = new AuthController(
        {
          resendVerificationEmail: async () => ({
            message:
              'If that email address is registered and unverified, a verification code has been sent.',
          }),
        },
        null,
        null,
        null,
        {
          extractToken: () => 'valid-token',
          verify: async () => ({ verified: true }),
        },
      );
      const res = await authCtrl.resendVerificationEmail(
        { headers: {}, ip: '127.0.0.1' },
        { email: 'user@example.com' },
      );
      expect(res.relay).toBeUndefined();
      expect(res.target).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // A05 & A08: File Upload Validation & HTML/URL Sanitization
  // -------------------------------------------------------------------------
  describe('A05/A08: File Upload Validation & Sanitization', () => {
    it('rejects disallowed image extensions and spoofed magic bytes', () => {
      expect(() =>
        validateImageUpload({
          originalname: 'xss.svg',
          mimetype: 'image/svg+xml',
          buffer: Buffer.from('<svg onload=alert(1)>'),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        validateImageUpload({
          originalname: 'fake.png',
          mimetype: 'image/png',
          buffer: Buffer.from('<html>not a png</html>'),
        }),
      ).toThrow(BadRequestException);

      const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(
        validateImageUpload({
          originalname: 'avatar.png',
          mimetype: 'image/png',
          buffer: validPng,
        }),
      ).toEqual({ ext: '.png', contentType: 'image/png' });
    });

    it('rejects disallowed audio extensions and spoofed audio bytes', () => {
      expect(() =>
        validateAudioUpload({
          originalname: 'shell.exe',
          mimetype: 'application/octet-stream',
          buffer: Buffer.from('MZ\x90\x00'),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        validateAudioUpload({
          originalname: 'fake.mp3',
          mimetype: 'audio/mpeg',
          buffer: Buffer.from('<script>alert(1)</script>'),
        }),
      ).toThrow(BadRequestException);

      const validMp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]); // ID3
      expect(
        validateAudioUpload({
          originalname: 'song.mp3',
          mimetype: 'audio/mpeg',
          buffer: validMp3,
        }),
      ).toEqual({ ext: '.mp3', contentType: 'audio/mpeg' });
    });

    it('validates media URLs and escapes HTML safely', () => {
      expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeMediaUrl('data:text/html,<script>1</script>')).toBe(false);
      expect(isSafeMediaUrl('//evil.example/track.mp3')).toBe(false);
      expect(isSafeMediaUrl('/audio/track.mp3')).toBe(true);
      expect(isSafeMediaUrl('https://cdn.example.com/song.mp3')).toBe(true);

      expect(escapeHtml('<script>"alert"&\'x\'</script>')).toBe(
        '&lt;script&gt;&quot;alert&quot;&amp;&#39;x&#39;&lt;/script&gt;',
      );
    });
  });

  // -------------------------------------------------------------------------
  // A06 & A07: Auth Bypass Closures & Rate Limiting
  // -------------------------------------------------------------------------
  describe('A06/A07: Authentication Hardening & Rate Limiting', () => {
    it('disables unverified Google OAuth endpoints', async () => {
      const authCtrl = new AuthController({});
      await expect(authCtrl.googleCallback()).rejects.toThrow(HttpException);
      await expect(authCtrl.googlePost()).rejects.toThrow(HttpException);
    });

    it('rejects raw UUIDs and access tokens in AuthService.refresh()', async () => {
      const authService = new AuthService();
      await expect(
        authService.refresh('11111111-1111-4111-8111-111111111111'),
      ).rejects.toThrow(HttpException);

      const accessToken = makeToken({ sub: '11111111-1111-4111-8111-111111111111', role: 'listener' });
      await expect(authService.refresh(accessToken)).rejects.toThrow(HttpException);
    });

    it('enforces sliding-window rate limits with 429 + Retry-After', () => {
      const limiter = createRateLimiter({ name: 'test-limiter', windowMs: 60000, max: 2 });
      const req = { ip: '127.0.0.1', method: 'POST', url: '/auth/signin', headers: {} };
      const headers = {};
      let statusCode = 200;
      const res = {
        setHeader: (k, v) => { headers[k] = v; },
        status: (code) => {
          statusCode = code;
          return { json: (body) => body };
        },
      };
      let nextCount = 0;
      const next = () => { nextCount += 1; };

      limiter(req, res, next);
      limiter(req, res, next);
      expect(nextCount).toBe(2);

      limiter(req, res, next);
      expect(nextCount).toBe(2);
      expect(statusCode).toBe(429);
      expect(headers['Retry-After']).toBeDefined();
    });
  });

  // -------------------------------------------------------------------------
  // A09 & A10: Security Logging Redaction & Safe Exception Filter
  // -------------------------------------------------------------------------
  describe('A09/A10: Logging Redaction & Global Exception Filter', () => {
    it('redacts sensitive fields and strips CRLF log injection characters', () => {
      const clean = sanitizeLogValue({
        username: 'alice\r\nFAKE_ADMIN_EVENT',
        password: 'super-secret-password',
        access_token: 'jwt.value.here',
        authorization: 'Bearer secret',
      });
      expect(clean.username).toBe('alice  FAKE_ADMIN_EVENT');
      expect(clean.password).toBe('[REDACTED]');
      expect(clean.access_token).toBe('[REDACTED]');
      expect(clean.authorization).toBe('[REDACTED]');
    });

    it('hides internal error messages and stack traces in AllExceptionsFilter', () => {
      const filter = new AllExceptionsFilter();
      let capturedStatus = null;
      let capturedBody = null;
      const host = {
        switchToHttp: () => ({
          getRequest: () => ({ method: 'GET', url: '/test', headers: {} }),
          getResponse: () => ({
            status: (code) => {
              capturedStatus = code;
              return {
                json: (body) => {
                  capturedBody = body;
                },
              };
            },
          }),
        }),
      };

      filter.catch(new Error('SELECT * FROM users WHERE secret_col = boom'), host);
      expect(capturedStatus).toBe(500);
      expect(capturedBody).toEqual({
        statusCode: 500,
        message: 'Internal server error',
      });
    });
  });
});
