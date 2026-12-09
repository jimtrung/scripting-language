/**
 * Artist avatar resolution.
 *
 * Artists used to share one placeholder image, which made every card in the
 * UI look identical. Avatars are resolved from Deezer's public artist search
 * (real artist photo, no API key required) and, when that lookup cannot find
 * an exact match, from a deterministic portrait pool so every artist still
 * gets a distinct, stable image.
 */

import { getStorageBaseUrl } from '../storage/rustfs.js';
import { ImageOptimizationService } from '../storage/image-optimization.service.js';

const artistImageOptimizer = new ImageOptimizationService();

const DEEZER_SEARCH_URL = 'https://api.deezer.com/search/artist';
const LOOKUP_TIMEOUT_MS = 3000;
const DOWNLOAD_TIMEOUT_MS = 10000;

/** Placeholder that older rows were created with; treated as "no avatar". */
export const LEGACY_ARTIST_AVATAR =
  'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4';

// Unsplash portrait photos used only when a real artist photo cannot be found.
const FALLBACK_PARAMS = '?auto=format&fit=crop&w=500&h=500&q=80';

export const FALLBACK_AVATARS = [
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e',
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb',
  'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d',
  'https://images.unsplash.com/photo-1517841905240-472988babdf9',
  'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7',
  'https://images.unsplash.com/photo-1527980965255-d3b416303d12',
  'https://images.unsplash.com/photo-1544005313-94ddf0286df2',
  'https://images.unsplash.com/photo-1552058544-f2b08422138a',
  'https://images.unsplash.com/photo-1488426862026-3ee34a7d66df',
  'https://images.unsplash.com/photo-1524504388940-b1c1722653e1',
].map((url) => `${url}${FALLBACK_PARAMS}`);

/**
 * Lowercase, strip accents and punctuation so "Lil' Romeo" matches
 * "Lil Romeo" and "R.E.M." matches "REM".
 */
export function normalizeArtistName(name) {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function hashName(name) {
  let hash = 2166136261;
  const normalized = normalizeArtistName(name) || 'artist';

  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

/** Stable fallback avatar for a name (same name always gives the same URL). */
export function pickFallbackAvatar(name) {
  return FALLBACK_AVATARS[hashName(name) % FALLBACK_AVATARS.length];
}

function isUsableUrl(url) {
  // Deezer returns ".../images/artist//" when the artist has no photo.
  return (
    typeof url === 'string' && /^https?:\/\//i.test(url) && !url.endsWith('/')
  );
}

/**
 * Look up the real artist photo on Deezer.
 * @param {string} name
 * @returns {Promise<string|null>}
 */
export async function lookupDeezerAvatar(name) {
  const query = (name || '').trim();
  if (!query) return null;

  const url = `${DEEZER_SEARCH_URL}?q=${encodeURIComponent(query)}&limit=5`;

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) return null;

    const body = await response.json();
    if (body && body.error) return null;

    const wanted = normalizeArtistName(query);
    const match = (body.data || []).find(
      (artist) =>
        artist &&
        normalizeArtistName(artist.name) === wanted &&
        isUsableUrl(artist.picture_big),
    );

    return match ? match.picture_big : null;
  } catch {
    // Network failures, timeouts, rate limits: fall back to a local portrait.
    return null;
  }
}

/**
 * Resolve a display avatar for an artist.
 * Never throws; always returns a URL.
 * @param {string} name
 * @returns {Promise<string>}
 */
export async function resolveArtistAvatar(name) {
  const photo = await lookupDeezerAvatar(name);
  return photo || pickFallbackAvatar(name);
}

/**
 * Pick the avatar to expose for a stored artist row. Missing or legacy
 * placeholder values fall back to a stable per-artist portrait.
 * @param {string} name
 * @param {string|null} avatarUrl
 * @returns {string}
 */
export function resolveStoredAvatar(name, avatarUrl) {
  if (avatarUrl === LEGACY_ARTIST_AVATAR || !isUsableUrl(avatarUrl)) {
    return pickFallbackAvatar(name);
  }
  return avatarUrl;
}

/** True when the avatar already lives in our object storage. */
export function isStoredAvatarUrl(url) {
  return typeof url === 'string' && url.startsWith(`${getStorageBaseUrl()}/`);
}

function extensionForContentType(contentType) {
  const type = (contentType || '').split(';')[0].trim().toLowerCase();

  switch (type) {
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    default:
      return '.jpg';
  }
}

/**
 * Download an external avatar and store it in RustFS under the artist's id.
 * Returns the public storage URL.
 *
 * @param {string} artistId
 * @param {string} sourceUrl
 * @returns {Promise<string>}
 */
export async function uploadArtistAvatar(artistId, sourceUrl) {
  if (isStoredAvatarUrl(sourceUrl)) return sourceUrl;

  const response = await fetch(sourceUrl, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    headers: { Accept: 'image/*' },
  });

  if (!response.ok) {
    throw new Error(`avatar download failed with HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || 'image/jpeg';
  if (!contentType.toLowerCase().startsWith('image/')) {
    throw new Error(`avatar source is not an image (${contentType})`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const result = await artistImageOptimizer.processAndUpload(buffer, {
    category: 'artist-avatar',
    entityId: artistId,
  });

  return result.primaryUrl;
}
