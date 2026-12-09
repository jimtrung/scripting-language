/**
 * Responsive image variant helpers for optimized WebP assets stored in RustFS/MinIO.
 *
 * Optimized URLs follow the predictable structure:
 *   .../images/{users|artists}/{id}/avatar/{version}/{64|128|256}.webp
 *   .../images/{tracks|albums}/{id}/cover/{version}/{160|300|600}.webp
 *
 * Legacy and external URLs are passed through untouched for full backward compatibility.
 */

const OPTIMIZED_IMAGE_RE =
  /\/images\/(users|artists|tracks|albums)\/[^/]+\/(avatar|cover)\/[^/]+\/(64|128|256|160|300|600)\.webp(\?.*)?$/i;

const UNSPLASH_HOST_RE = /^https:\/\/images\.unsplash\.com\/photo-/i;

export type AvatarVariantSize = 64 | 128 | 256;
export type CoverVariantSize = 160 | 300 | 600;
export type ImageVariantSize = AvatarVariantSize | CoverVariantSize;

export function isOptimizedImageUrl(url?: string): boolean {
  return typeof url === 'string' && OPTIMIZED_IMAGE_RE.test(url);
}

/**
 * Constrain bare Unsplash URLs (which otherwise download multi-MB 4K originals)
 * to a fast WebP/auto-format target width.
 */
export function optimizeExternalImageUrl(
  url: string | undefined,
  maxWidth = 300,
): string | undefined {
  if (!url) return undefined;
  if (!UNSPLASH_HOST_RE.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has('w')) {
      parsed.searchParams.set('auto', 'format');
      parsed.searchParams.set('fit', 'crop');
      parsed.searchParams.set('w', String(maxWidth));
      parsed.searchParams.set('q', '80');
      return parsed.toString();
    }
    return url;
  } catch {
    return url;
  }
}

/**
 * Swap the filename of an optimized variant URL to request a specific target width.
 * Returns the original URL unchanged for legacy or external URLs.
 */
export function getImageVariantUrl(
  url: string | undefined,
  size: ImageVariantSize,
): string | undefined {
  if (!url) return undefined;
  if (!isOptimizedImageUrl(url)) return url;

  const [base, query] = url.split('?');
  const dir = base.slice(0, base.lastIndexOf('/'));
  const isAvatar = /\/avatar\/[^/]+\//.test(base);

  const validSize = isAvatar
    ? ([64, 128, 256].includes(size) ? size : 256)
    : ([160, 300, 600].includes(size) ? size : 300);

  return `${dir}/${validSize}.webp${query ? `?${query}` : ''}`;
}

/**
 * Build an HTML srcset string for an optimized variant URL.
 * Returns undefined for legacy/external URLs so the browser uses `src` normally.
 */
export function buildImageSrcSet(url?: string): string | undefined {
  if (!url || !isOptimizedImageUrl(url)) return undefined;

  const [base, query] = url.split('?');
  const dir = base.slice(0, base.lastIndexOf('/'));
  const suffix = query ? `?${query}` : '';
  const isAvatar = /\/avatar\/[^/]+\//.test(base);
  const widths = isAvatar ? [64, 128, 256] : [160, 300, 600];

  return widths.map((w) => `${dir}/${w}.webp${suffix} ${w}w`).join(', ');
}
