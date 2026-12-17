import { MEDIA_CDN_BASE_URL, STORAGE_BASE_URL } from '../constants/env';

/**
 * Centralized Media URL resolver.
 * Routes public media (audio, covers, avatars) through MEDIA_CDN_BASE_URL
 * (e.g. https://media.jimtrung.xyz) in production, or STORAGE_BASE_URL in development.
 */

const INTERNAL_STORAGE_RE = /^https?:\/\/(rustfs|127\.0\.0\.1|localhost):9000\/([^/]+)\/(.+)$/i;

const normalizeRelativePath = (value: string): string =>
  value.startsWith('/') ? value : `/${value}`;

const ACTIVE_MEDIA_BASE = MEDIA_CDN_BASE_URL || STORAGE_BASE_URL;

export const resolveMediaUrl = (raw?: string): string | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  // Rewrite internal Docker/local RustFS URLs (e.g. http://rustfs:9000/<bucket>/...)
  // to the configured public CDN / storage base URL.
  const internalMatch = trimmed.match(INTERNAL_STORAGE_RE);
  if (internalMatch) {
    const [, host, , objectKey] = internalMatch;
    const isDirectLocalStorage = /^https?:\/\/(127\.0\.0\.1|localhost):9000(\/|$)/i.test(
      ACTIVE_MEDIA_BASE,
    );
    if (isDirectLocalStorage && host.toLowerCase() !== 'rustfs') {
      return trimmed;
    }
    return `${ACTIVE_MEDIA_BASE}/${objectKey.replace(/^\/+/, '')}`;
  }

  // Rewrite legacy /storage/<key> paths onto the dedicated CDN domain when configured
  if (
    trimmed.startsWith('/storage/') &&
    /^https?:\/\//i.test(ACTIVE_MEDIA_BASE)
  ) {
    return `${ACTIVE_MEDIA_BASE}/${trimmed.slice('/storage/'.length).replace(/^\/+/, '')}`;
  }

  // Already a full external URL (e.g. https://media.jimtrung.xyz/... or https://images.unsplash.com/...)
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      trimmed.startsWith(`http://${window.location.host}/`)
    ) {
      return `https://${trimmed.slice('http://'.length)}`;
    }
    return trimmed;
  }

  // Already prefixed with relative STORAGE_BASE_URL (e.g. /storage/audio/...)
  if (ACTIVE_MEDIA_BASE.startsWith('/') && trimmed.startsWith(`${ACTIVE_MEDIA_BASE}/`)) {
    return trimmed;
  }

  return `${ACTIVE_MEDIA_BASE}${normalizeRelativePath(trimmed)}`;
};

/**
 * Convert a relative or internal audio URL to a browser-accessible URL.
 */
export const getAudioUrl = (audioUrl?: string): string | undefined =>
  resolveMediaUrl(audioUrl);

/**
 * Convert a relative or internal cover/avatar URL to a browser-accessible URL.
 */
export const getCoverUrl = (coverUrl?: string): string | undefined =>
  resolveMediaUrl(coverUrl);

export const DEFAULT_PLAYLIST_COVER =
  'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?q=80&w=1000&auto=format&fit=crop';
