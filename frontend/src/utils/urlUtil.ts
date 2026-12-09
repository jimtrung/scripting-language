import { STORAGE_BASE_URL } from '../constants/env';

/**
 * Utility functions for constructing full URLs from relative paths
 */

const normalizeRelativePath = (value: string): string =>
  value.startsWith('/') ? value : `/${value}`;

/**
 * Convert a relative audio URL to a full URL (supports HTTPS / reverse-proxy via VITE_STORAGE_PUBLIC_URL).
 */
export const getAudioUrl = (audioUrl?: string): string | undefined => {
  if (!audioUrl) return undefined;
  const trimmed = audioUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `${STORAGE_BASE_URL}${normalizeRelativePath(trimmed)}`;
};

/**
 * Convert a relative cover URL to a full URL (supports HTTPS / reverse-proxy via VITE_STORAGE_PUBLIC_URL).
 */
export const getCoverUrl = (coverUrl?: string): string | undefined => {
  if (!coverUrl) return undefined;
  const trimmed = coverUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `${STORAGE_BASE_URL}${normalizeRelativePath(trimmed)}`;
};

export const DEFAULT_PLAYLIST_COVER =
  'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?q=80&w=1000&auto=format&fit=crop';
