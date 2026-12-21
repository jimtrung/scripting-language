import { http } from './http';

export interface ArtistApplication {
  id: string;
  userId: string;
  stageName: string;
  bio: string;
  genre: string;
  portfolioUrl?: string | null;
  avatarUrl?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewerId?: string | null;
  reviewerUsername?: string | null;
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MyArtistApplicationResponse {
  role: 'listener' | 'artist' | 'admin' | 'moderator';
  isArtist: boolean;
  artist: ArtistStudioProfile | null;
  latestApplication: ArtistApplication | null;
  applications: ArtistApplication[];
}

export interface ArtistStudioProfile {
  id: string;
  name: string;
  username: string;
  avatarUrl: string;
  bio?: string;
  genre?: string;
  isVerified: boolean;
  userId?: string | null;
  followersCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ArtistStudioTrack {
  id: string;
  artistId: string;
  artistName: string;
  title: string;
  audioUrl: string;
  coverUrl: string;
  trackNumber: number;
  duration: number;
  isPremiumOnly: boolean;
  playCount: number;
  likesCount: number;
  createdAt: string;
  updatedAt?: string;
}

export interface ArtistStudioPlaylist {
  id: string;
  ownerId: string;
  ownerName?: string;
  name: string;
  isPublic: boolean;
  trackCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ArtistFollowerItem {
  id: string;
  username: string;
  name: string;
  avatarUrl?: string | null;
  followedAt: string;
}

export interface ArtistStats {
  artist: ArtistStudioProfile;
  followersCount: number;
  tracksCount: number;
  playlistsCount: number;
  totalPlays: number;
  totalLikes: number;
  topTracks: ArtistStudioTrack[];
  recentFollowers: ArtistFollowerItem[];
  monthlyPlays: { month: string; plays: number }[];
}

export const artistApi = {
  // Public directory & follow
  getArtists: (page = 1, pageSize = 20): Promise<any[]> =>
    http.get(`/artist?page=${page}&pageSize=${pageSize}`).then((res) => res.data),

  followArtist: (id: string): Promise<any> =>
    http.post(`/artist/${id}/follow`).then((res) => res.data),

  unfollowArtist: (id: string): Promise<any> =>
    http.delete(`/artist/${id}/follow`).then((res) => res.data),

  checkFollowStatus: (id: string): Promise<boolean> =>
    http.get(`/artist/${id}/follow/status`).then((res) => Boolean(res.data?.isFollowing)),

  getPublicArtistTracks: (artistId: string): Promise<ArtistStudioTrack[]> =>
    http
      .get(`/artist/${encodeURIComponent(artistId)}/tracks`)
      .then((res) => (Array.isArray(res.data) ? res.data : [])),

  getPublicArtistPlaylists: (artistId: string): Promise<any[]> =>
    http
      .get(`/artist/${encodeURIComponent(artistId)}/playlists`)
      .then((res) => (Array.isArray(res.data) ? res.data : [])),

  // Artist registration applications
  getMyApplication: (): Promise<MyArtistApplicationResponse> =>
    http.get('/artist/applications/me').then((res) => res.data),

  submitApplication: (payload: {
    stageName: string;
    bio?: string;
    genre?: string;
    portfolioUrl?: string;
    avatar?: File | null;
    captchaToken?: string;
  }): Promise<ArtistApplication> => {
    if (payload.avatar) {
      const formData = new FormData();
      formData.append('stage_name', payload.stageName);
      if (payload.bio) formData.append('bio', payload.bio);
      if (payload.genre) formData.append('genre', payload.genre);
      if (payload.portfolioUrl) formData.append('portfolio_url', payload.portfolioUrl);
      if (payload.captchaToken) formData.append('captchaToken', payload.captchaToken);
      formData.append('avatar', payload.avatar);
      return http
        .post('/artist/applications', formData, {
          headers: {
            'Content-Type': 'multipart/form-data',
            ...(payload.captchaToken ? { 'X-Turnstile-Token': payload.captchaToken } : {}),
          },
        })
        .then((res) => res.data);
    }

    return http
      .post(
        '/artist/applications',
        {
          stage_name: payload.stageName,
          bio: payload.bio || '',
          genre: payload.genre || '',
          portfolio_url: payload.portfolioUrl || undefined,
          captchaToken: payload.captchaToken || undefined,
        },
        payload.captchaToken
          ? { headers: { 'X-Turnstile-Token': payload.captchaToken } }
          : undefined,
      )
      .then((res) => res.data);
  },

  // Artist studio profile & stats
  getStudioProfile: (): Promise<ArtistStudioProfile> =>
    http.get('/artist/profile').then((res) => res.data),

  updateStudioProfile: (payload: {
    name?: string;
    bio?: string;
    genre?: string;
  }): Promise<ArtistStudioProfile> =>
    http.put('/artist/profile', payload).then((res) => res.data),

  getStudioStats: (): Promise<ArtistStats> =>
    http.get('/artist/stats').then((res) => res.data),

  // Artist studio tracks
  getStudioTracks: (): Promise<ArtistStudioTrack[]> =>
    http.get('/artist/tracks').then((res) => (Array.isArray(res.data) ? res.data : [])),

  uploadTrack: (payload: {
    title: string;
    audioFile?: File | null;
    audioUrl?: string;
    coverFile?: File | null;
    coverUrl?: string;
    duration?: number;
    trackNumber?: number;
    isPremiumOnly?: boolean;
  }): Promise<ArtistStudioTrack> => {
    const formData = new FormData();
    formData.append('title', payload.title);
    if (payload.audioFile) formData.append('audio', payload.audioFile);
    if (payload.audioUrl) formData.append('audio_url', payload.audioUrl);
    if (payload.coverFile) formData.append('cover', payload.coverFile);
    if (payload.coverUrl) formData.append('cover_url', payload.coverUrl);
    if (payload.duration !== undefined) formData.append('duration', String(payload.duration));
    if (payload.trackNumber !== undefined) {
      formData.append('track_number', String(payload.trackNumber));
    }
    formData.append('is_premium_only', String(Boolean(payload.isPremiumOnly)));

    return http
      .post('/artist/tracks/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((res) => res.data);
  },

  deleteTrack: (id: string): Promise<any> =>
    http.delete(`/artist/tracks/${encodeURIComponent(id)}`).then((res) => res.data),

  // Artist studio playlists
  getStudioPlaylists: (): Promise<ArtistStudioPlaylist[]> =>
    http.get('/artist/playlists').then((res) => (Array.isArray(res.data) ? res.data : [])),

  createPlaylist: (payload: {
    name: string;
    isPublic?: boolean;
    trackIds?: string[];
  }): Promise<ArtistStudioPlaylist> =>
    http
      .post('/artist/playlists', {
        name: payload.name,
        is_public: payload.isPublic ?? true,
        track_ids: payload.trackIds || [],
      })
      .then((res) => res.data),

  deletePlaylist: (id: string): Promise<any> =>
    http.delete(`/artist/playlists/${encodeURIComponent(id)}`).then((res) => res.data),
};
