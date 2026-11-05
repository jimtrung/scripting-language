/**
 * Local artwork fallbacks.
 *
 * The catalogue keeps its artwork in object storage. When a cover cannot be
 * fetched (empty bucket, offline preview, stale URL), we fall back to one of the
 * curated local covers below so cards keep their editorial composition instead
 * of collapsing into empty tiles. The choice is deterministic per id, so a
 * playlist or track always gets the same cover across renders.
 */

const FALLBACK_COVERS = [
  '/covers/resonance-01.jpg',
  '/covers/resonance-02.jpg',
  '/covers/resonance-03.jpg',
  '/covers/resonance-04.jpg',
  '/covers/resonance-05.png',
  '/covers/resonance-06.jpg',
  '/covers/resonance-07.jpg',
  '/covers/resonance-08.jpg',
] as const;

const resolveAsset = (path: string): string => {
  if (typeof window === 'undefined') return path;
  return new URL(path, window.location.origin).href;
};

export const fallbackArtwork = (seed = ''): string => {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }

  const cover = FALLBACK_COVERS[Math.abs(hash) % FALLBACK_COVERS.length];
  return resolveAsset(cover);
};
