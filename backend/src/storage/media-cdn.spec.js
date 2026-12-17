import { MediaCdnService } from './media-cdn.service';
import { StreamController } from '../track/stream.controller';

describe('Media CDN Integration & Delivery Security', () => {
  let service;
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...origEnv,
      MEDIA_CDN_BASE_URL: 'https://media.jimtrung.xyz',
      RUSTFS_INTERNAL_ENDPOINT: 'http://rustfs:9000',
      RUSTFS_BUCKET: 'scripting-language',
      RUSTFS_ACCESS_KEY: 'test-access-key',
      RUSTFS_SECRET_KEY: 'test-secret-key-123456',
    };
    service = new MediaCdnService();
  });

  afterAll(() => {
    process.env = origEnv;
  });

  it('rewrites internal RustFS URLs and relative object keys to HTTPS CDN URLs', () => {
    expect(
      service.toPublicMediaUrl('http://rustfs:9000/scripting-language/audio/tracks/abc.mp3'),
    ).toBe('https://media.jimtrung.xyz/audio/tracks/abc.mp3');

    expect(service.toPublicMediaUrl('/storage/images/tracks/1/cover/v1/300.webp')).toBe(
      'https://media.jimtrung.xyz/images/tracks/1/cover/v1/300.webp',
    );

    // Preserves external third-party URLs
    expect(service.toPublicMediaUrl('https://images.unsplash.com/photo-123')).toBe(
      'https://images.unsplash.com/photo-123',
    );
  });

  it('blocks path traversal and refuses to expose private object keys via public CDN URLs', () => {
    expect(service.sanitizeObjectKey('../etc/passwd')).toBeNull();
    expect(service.sanitizeObjectKey('audio/../../secret.key')).toBeNull();
    expect(service.isPrivateObjectKey('private/docs/contract.pdf')).toBe(true);
    expect(service.isPrivateObjectKey('backups/db.sql.enc')).toBe(true);
    expect(service.isPublicObjectKey('audio/tracks/song.mp3')).toBe(true);

    expect(() => service.toPublicMediaUrl('private/users/1/export.json')).toThrow(
      /Private media objects cannot be exposed/i,
    );
    expect(() =>
      service.toPublicMediaUrl('http://rustfs:9000/scripting-language/backups/2026.sql.enc'),
    ).toThrow(/Private media objects cannot be exposed/i);
  });

  it('generates AWS SigV4 presigned URLs for private media objects', () => {
    const signed = service.generateSignedPrivateUrl('private/exports/report.pdf', 180);
    expect(signed).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(signed).toContain('X-Amz-Expires=180');
    expect(signed).toContain('X-Amz-Signature=');
    expect(signed).toContain('/private/exports/report.pdf');
  });

  it('purges only affected public media URLs via Cloudflare API and skips private keys', async () => {
    process.env.CLOUDFLARE_ZONE_ID = 'zone-123';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token-secret';

    const batchSpy = jest
      .spyOn(service, '_sendCloudflarePurgeBatch')
      .mockResolvedValue(true);

    const res = await service.purgeCdnUrls([
      'audio/tracks/track-1.mp3',
      'private/backups/secret.enc',
      'https://media.jimtrung.xyz/images/tracks/1/cover/v1/300.webp?v=1',
    ]);

    expect(res.purged).toBe(true);
    expect(res.count).toBe(2);
    expect(batchSpy).toHaveBeenCalledWith('zone-123', 'cf-token-secret', [
      'https://media.jimtrung.xyz/audio/tracks/track-1.mp3',
      'https://media.jimtrung.xyz/images/tracks/1/cover/v1/300.webp',
    ]);
  });

  it('blocks disabled tracks from streaming and redirects published tracks through CDN', async () => {
    const mockTrackService = {
      findById: jest.fn(),
    };
    const controller = new StreamController(mockTrackService, null, service);

    const makeRes = () => {
      const res = {
        statusCode: 200,
        body: null,
        redirectUrl: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
        redirect(url) {
          this.redirectUrl = url;
          return this;
        },
      };
      return res;
    };

    // Disabled (hidden) track -> 403 TRACK_DISABLED
    mockTrackService.findById.mockResolvedValue({
      id: 'track-disabled',
      status: 'hidden',
      audio_url: 'http://rustfs:9000/scripting-language/audio/tracks/disabled.mp3',
    });
    const res1 = makeRes();
    await controller.streamTrack('track-disabled', null, { headers: {} }, res1);
    expect(res1.statusCode).toBe(403);
    expect(res1.body.code).toBe('TRACK_DISABLED');

    // Published track -> redirected to public CDN URL
    mockTrackService.findById.mockResolvedValue({
      id: 'track-live',
      status: 'published',
      audio_url: 'http://rustfs:9000/scripting-language/audio/tracks/live.mp3',
    });
    const res2 = makeRes();
    await controller.streamTrack('track-live', null, { headers: {} }, res2);
    expect(res2.redirectUrl).toBe('https://media.jimtrung.xyz/audio/tracks/live.mp3');
  });
});
