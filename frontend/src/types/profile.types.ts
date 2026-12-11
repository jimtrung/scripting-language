export interface Profile {
  userId: string;
  artistId?: string | null;
  username: string;
  name: string;
  avatarUrl: string;
  bio?: string;
  genre?: string;
  isVerified?: boolean;
  isPremium?: boolean;
  role?: 'listener' | 'artist' | 'admin' | 'moderator';
  followers?: number;
  following?: number;
  playlists?: number;
  createdAt: string;
  updatedAt: string;
}
