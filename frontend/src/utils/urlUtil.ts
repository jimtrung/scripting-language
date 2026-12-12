import { STORAGE_BASE_URL } from '../constants/env';

/**
 * Utility functions for constructing full URLs from relative or internal-storage paths
 */

const INTERNAL_STORAGE_RE = /^https?:\/\/(rustfs|127\.0\.0\.1|localhost):9000\/([^/]+)\/(.+)$/i;

const normalizeRelativePath = (value: string): string =>
  value.startsWith('/') ? value : `/${value}`;

const resolveMediaUrl = (raw?: string): string | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  // Rewrite internal Docker/local RustFS URLs (e.g. http://rustfs:9000/<bucket>/...)
  // to the browser-accessible STORAGE_BASE_URL (e.g. /storage/...).
  // In local dev where STORAGE_BASE_URL points directly to localhost:9000,
  // preserve already-accessible localhost/127.0.0.1 bucket URLs as-is.
  const internalMatch = trimmed.match(INTERNAL_STORAGE_RE);
  if (internalMatch) {
    const [, host, , objectKey] = internalMatch;
    const isDirectLocalStorage = /^https?:\/\/(127\.0\.0\.1|localhost):9000(\/|$)/i.test(
      STORAGE_BASE_URL,
    );
    if (isDirectLocalStorage && host.toLowerCase() !== 'rustfs') {
      return trimmed;
    }
    return `${STORAGE_BASE_URL}/${objectKey.replace(/^\/+/, '')}`;
  }

  // Already a full external URL (e.g. https://images.unsplash.com/...)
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

  // Already prefixed with STORAGE_BASE_URL (e.g. /storage/audio/...)
  if (STORAGE_BASE_URL.startsWith('/') && trimmed.startsWith(`${STORAGE_BASE_URL}/`)) {
    return trimmed;
  }

  return `${STORAGE_BASE_URL}${normalizeRelativePath(trimmed)}`;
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
