/**
 * Profile boundary adapter.
 *
 * The backend speaks snake_case (`avatar_url`, `is_verified`, `created_at`,
 * `user_id`); the app speaks camelCase (`avatarUrl`, `isVerified`,
 * `createdAt`, `userId`). Normalize once at the edge instead of spreading
 * dual-field handling across components.
 */

export interface RawProfile {
  id?: string;
  user_id?: string;
  userId?: string;
  artist_id?: string | null;
  artistId?: string | null;
  username?: string;
  name?: string;
  email?: string;
  avatar_url?: string;
  avatarUrl?: string;
  is_verified?: boolean;
  isVerified?: boolean;
  is_premium?: boolean;
  isPremium?: boolean;
  role?: 'listener' | 'artist' | 'admin' | 'moderator';
  created_at?: string;
  createdAt?: string;
  updated_at?: string;
  updatedAt?: string;
  bio?: string;
  followers?: number;
  following?: number;
}

export const normalizeProfile = (raw: RawProfile | null | undefined) => {
  if (!raw) return null;

  return {
    ...raw,
    id: raw.id ?? raw.user_id ?? raw.userId,
    userId: raw.userId ?? raw.user_id ?? raw.id,
    artistId: raw.artistId ?? raw.artist_id ?? null,
    username: raw.username ?? '',
    name: raw.name ?? raw.username ?? '',
    avatarUrl: raw.avatarUrl ?? raw.avatar_url ?? '',
    isVerified: raw.isVerified ?? raw.is_verified ?? false,
    isPremium: raw.isPremium ?? raw.is_premium ?? false,
    role: raw.role,
    createdAt: raw.createdAt ?? raw.created_at,
    updatedAt: raw.updatedAt ?? raw.updated_at,
    followers: raw.followers ?? 0,
    following: raw.following ?? 0,
  };
};
