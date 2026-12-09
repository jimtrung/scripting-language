import { jest } from '@jest/globals';
import sharp from 'sharp';
import { BadRequestException } from '@nestjs/common';
import {
  ImageOptimizationService,
  MAX_IMAGE_FILE_SIZE,
  IMMUTABLE_CACHE_CONTROL,
  isOptimizedVariantUrl,
  deriveImageVariants,
  sanitizeEntityId,
} from './image-optimization.service';

async function createSampleImage({
  width = 800,
  height = 600,
  format = 'jpeg',
  alpha = false,
} = {}) {
  const channels = alpha ? 4 : 3;
  const background = alpha
    ? { r: 216, g: 255, b: 79, alpha: 0.5 }
    : { r: 40, g: 120, b: 220 };
  const pipeline = sharp({
    create: { width, height, channels, background },
  });
  if (format === 'png') return pipeline.png().toBuffer();
  if (format === 'webp') return pipeline.webp().toBuffer();
  return pipeline.jpeg().toBuffer();
}

describe('ImageOptimizationService', () => {
  it('validates JPEG, PNG, and WebP formats and rejects invalid/corrupted buffers', async () => {
    const svc = new ImageOptimizationService();
    const jpg = await createSampleImage({ width: 400, height: 300, format: 'jpeg' });
    const meta = await svc.validateBuffer(jpg);
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(400);
    expect(meta.height).toBe(300);

    await expect(svc.validateBuffer(Buffer.alloc(0))).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      svc.validateBuffer(Buffer.from('<svg onload=alert(1)></svg>')),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.validateBuffer(Buffer.from('not-an-image-at-all')),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects oversized image buffers (> 10 MB)', async () => {
    const svc = new ImageOptimizationService();
    const oversized = Buffer.alloc(MAX_IMAGE_FILE_SIZE + 1);
    await expect(svc.validateBuffer(oversized)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('generates WebP variants preserving aspect ratio for track covers (160, 300, 600)', async () => {
    const svc = new ImageOptimizationService();
    const landscape = await createSampleImage({ width: 1200, height: 600, format: 'jpeg' });
    const result = await svc.generateVariants(landscape, 'track-cover');

    expect(result.variants.map((v) => v.size)).toEqual([160, 300, 600]);
    expect(result.primarySize).toBe(300);

    for (const v of result.variants) {
      expect(v.contentType).toBe('image/webp');
      const vMeta = await sharp(v.buffer).metadata();
      expect(vMeta.format).toBe('webp');
      expect(vMeta.width).toBe(v.size);
      // 2:1 aspect ratio preserved
      expect(vMeta.height).toBe(v.size / 2);
    }
  });

  it('never upscales small source images', async () => {
    const svc = new ImageOptimizationService();
    const tiny = await createSampleImage({ width: 80, height: 80, format: 'png' });
    const result = await svc.generateVariants(tiny, 'user-avatar');

    const v64 = result.variants.find((v) => v.size === 64);
    const v128 = result.variants.find((v) => v.size === 128);
    const v256 = result.variants.find((v) => v.size === 256);

    expect(v64.width).toBe(64);
    expect(v128.width).toBe(80); // Not upscaled to 128
    expect(v256.width).toBe(80); // Not upscaled to 256
  });

  it('preserves alpha transparency when converting PNG to WebP', async () => {
    const svc = new ImageOptimizationService();
    const transparentPng = await createSampleImage({
      width: 300,
      height: 300,
      format: 'png',
      alpha: true,
    });
    const result = await svc.generateVariants(transparentPng, 'user-avatar');
    expect(result.original.hasAlpha).toBe(true);

    const v128Meta = await sharp(result.variants[1].buffer).metadata();
    expect(v128Meta.format).toBe('webp');
    expect(v128Meta.hasAlpha).toBe(true);
  });

  it('uploads original + variants with immutable Cache-Control and rolls back on partial failure', async () => {
    const uploaded = [];
    const removed = [];
    const mockStorage = {
      upload: jest.fn(async (_buf, key, _mime, _bucket, opts) => {
        uploaded.push({ key, cacheControl: opts?.cacheControl });
        return { key, url: `http://127.0.0.1:9000/scripting-language/${key}` };
      }),
      remove: jest.fn(async (key) => {
        removed.push(key);
        return { key, deleted: true };
      }),
    };

    const svc = new ImageOptimizationService(mockStorage);
    const img = await createSampleImage({ width: 500, height: 500, format: 'jpeg' });
    const res = await svc.processAndUpload(img, {
      category: 'user-avatar',
      entityId: 'user-123',
      version: 'v1',
    });

    expect(res.primaryUrl).toBe(
      'http://127.0.0.1:9000/scripting-language/images/users/user-123/avatar/v1/256.webp',
    );
    expect(uploaded).toHaveLength(4); // original.jpg + 64, 128, 256
    for (const item of uploaded) {
      expect(item.cacheControl).toBe(IMMUTABLE_CACHE_CONTROL);
    }

    // Delete variants by primary URL
    await svc.deleteVariantsByUrl(res.primaryUrl);
    expect(removed).toContain('images/users/user-123/avatar/v1/64.webp');
    expect(removed).toContain('images/users/user-123/avatar/v1/256.webp');
    expect(removed).toContain('images/users/user-123/avatar/v1/original.jpg');

    // Partial failure rollback
    let calls = 0;
    const failingRemoved = [];
    const failingStorage = {
      upload: jest.fn(async (_buf, key) => {
        calls += 1;
        if (calls === 3) throw new Error('Simulated S3 failure');
        return { key, url: `http://127.0.0.1:9000/scripting-language/${key}` };
      }),
      remove: jest.fn(async (key) => {
        failingRemoved.push(key);
        return { key, deleted: true };
      }),
    };
    const svcFail = new ImageOptimizationService(failingStorage);
    await expect(
      svcFail.processAndUpload(img, {
        category: 'track-cover',
        entityId: 'track-99',
        version: 'v2',
      }),
    ).rejects.toThrow('Simulated S3 failure');
    expect(failingRemoved).toHaveLength(2);
  });

  it('sanitizes entity IDs and preserves backward compatibility for legacy URLs', () => {
    expect(sanitizeEntityId('../etc/passwd')).toBe('etcpasswd');
    expect(() => sanitizeEntityId('///')).toThrow(BadRequestException);

    const optUrl =
      'http://127.0.0.1:9000/musicstream/images/tracks/t1/cover/abc123/300.webp';
    expect(isOptimizedVariantUrl(optUrl)).toBe(true);
    expect(deriveImageVariants(optUrl)).toEqual({
      160: 'http://127.0.0.1:9000/musicstream/images/tracks/t1/cover/abc123/160.webp',
      300: 'http://127.0.0.1:9000/musicstream/images/tracks/t1/cover/abc123/300.webp',
      600: 'http://127.0.0.1:9000/musicstream/images/tracks/t1/cover/abc123/600.webp',
    });

    // Legacy URL returns null variants (untouched)
    const legacyUrl = 'http://127.0.0.1:9000/musicstream/images/covers/old.jpg';
    expect(isOptimizedVariantUrl(legacyUrl)).toBe(false);
    expect(deriveImageVariants(legacyUrl)).toBeNull();
  });
});
