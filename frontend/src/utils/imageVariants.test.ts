import { describe, it, expect } from 'vitest';
import {
  isOptimizedImageUrl,
  getImageVariantUrl,
  buildImageSrcSet,
} from './imageVariants';

describe('imageVariants', () => {
  const avatarUrl =
    'http://127.0.0.1:9000/musicstream/images/users/u-1/avatar/v1/256.webp';
  const coverUrl =
    'http://127.0.0.1:9000/musicstream/images/tracks/t-1/cover/v2/300.webp';
  const legacyUrl =
    'http://127.0.0.1:9000/musicstream/images/covers/legacy-cover.jpg';

  it('identifies optimized WebP variant URLs vs legacy URLs', () => {
    expect(isOptimizedImageUrl(avatarUrl)).toBe(true);
    expect(isOptimizedImageUrl(coverUrl)).toBe(true);
    expect(isOptimizedImageUrl(legacyUrl)).toBe(false);
    expect(isOptimizedImageUrl('https://images.unsplash.com/photo-123')).toBe(false);
  });

  it('swaps variant sizes cleanly and leaves legacy URLs untouched', () => {
    expect(getImageVariantUrl(avatarUrl, 64)).toBe(
      'http://127.0.0.1:9000/musicstream/images/users/u-1/avatar/v1/64.webp',
    );
    expect(getImageVariantUrl(coverUrl, 600)).toBe(
      'http://127.0.0.1:9000/musicstream/images/tracks/t-1/cover/v2/600.webp',
    );
    expect(getImageVariantUrl(legacyUrl, 160)).toBe(legacyUrl);
  });

  it('builds responsive srcset for avatar and cover variants', () => {
    expect(buildImageSrcSet(avatarUrl)).toBe(
      'http://127.0.0.1:9000/musicstream/images/users/u-1/avatar/v1/64.webp 64w, ' +
        'http://127.0.0.1:9000/musicstream/images/users/u-1/avatar/v1/128.webp 128w, ' +
        'http://127.0.0.1:9000/musicstream/images/users/u-1/avatar/v1/256.webp 256w',
    );
    expect(buildImageSrcSet(coverUrl)).toBe(
      'http://127.0.0.1:9000/musicstream/images/tracks/t-1/cover/v2/160.webp 160w, ' +
        'http://127.0.0.1:9000/musicstream/images/tracks/t-1/cover/v2/300.webp 300w, ' +
        'http://127.0.0.1:9000/musicstream/images/tracks/t-1/cover/v2/600.webp 600w',
    );
    expect(buildImageSrcSet(legacyUrl)).toBeUndefined();
  });
});
