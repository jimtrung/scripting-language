import type { Playlist, Track, UserProfile } from '../types';

/**
 * Local demo catalogue.
 *
 * Used only when the API returns no catalogue (offline preview, empty database or
 * a failed home request) so the dashboard never renders as a blank page. Real API
 * data always wins. Artwork lives in `frontend/public/covers` and `public/artists`.
 */

const asset = (path: string): string => {
  if (typeof window === 'undefined') return path;
  return new URL(path, window.location.origin).href;
};

const makeTrack = (
  id: string,
  title: string,
  artistName: string,
  duration: number,
  cover: string,
): Track => ({
  id,
  title,
  artistId: `artist-${artistName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  artistName,
  audioUrl: '',
  coverUrl: asset(cover),
  duration,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

export const demoArtists: UserProfile[] = [
  {
    id: 'artist-vu',
    name: 'Vũ.',
    username: 'vu',
    avatar: asset('/artists/artist-01.png'),
    role: 'artist',
    followers: 128400,
  },
  {
    id: 'artist-bich-phuong',
    name: 'Bích Phương',
    username: 'bichphuong',
    avatar: asset('/artists/artist-02.png'),
    role: 'artist',
    followers: 98600,
  },
  {
    id: 'artist-da-lab',
    name: 'Da LAB',
    username: 'dalab',
    avatar: asset('/artists/artist-03.png'),
    role: 'artist',
    followers: 204800,
  },
  {
    id: 'artist-son-tung',
    name: 'Sơn Tùng M-TP',
    username: 'sontungmtp',
    avatar: asset('/artists/artist-04.png'),
    role: 'artist',
    followers: 512000,
  },
  {
    id: 'artist-tlinh',
    name: 'tlinh',
    username: 'tlinh',
    avatar: asset('/artists/artist-05.png'),
    role: 'artist',
    followers: 87300,
  },
];

export const demoTracks: Track[] = [
  makeTrack('track-01', 'Bầu Trời Mới', 'Da LAB', 236, '/covers/resonance-07.jpg'),
  makeTrack('track-02', 'Nâng Chén Tiêu Sầu', 'Bích Phương', 214, '/covers/resonance-03.jpg'),
  makeTrack('track-03', 'Bình Yên', 'Vũ.', 248, '/covers/resonance-02.jpg'),
  makeTrack('track-04', 'Từng Ngày Yêu Em', 'tlinh', 195, '/covers/resonance-04.jpg'),
  makeTrack('track-05', 'Đừng Làm Trái Tim Anh Đau', 'Sơn Tùng M-TP', 258, '/covers/resonance-01.jpg'),
  makeTrack('track-06', 'Từng Là', 'Vũ.', 221, '/covers/resonance-06.jpg'),
  makeTrack('track-07', 'Late Night Signal', 'tlinh', 187, '/covers/resonance-05.png'),
  makeTrack('track-08', 'Cascade', 'Da LAB', 203, '/covers/resonance-08.jpg'),
];

const trackById = (id: string): Track => demoTracks.find((track) => track.id === id)!;

const playlist = (
  id: string,
  name: string,
  description: string,
  cover: string,
  trackIds: string[],
): Playlist & { tracksData: Track[] } => {
  const tracksData = trackIds.map(trackById);
  return {
    id,
    name,
    description,
    cover: asset(cover),
    owner: 'Resonance Editorial',
    ownerId: 'resonance-editorial',
    trackIds,
    followers: 4200,
    tracksData,
  };
};

export const demoPlaylists: Array<Playlist & { tracksData: Track[] }> = [
  playlist(
    'playlist-late-night',
    'Late Night in Sài Gòn',
    'Neon streets, slow tempos and the sound of the city after midnight.',
    '/covers/resonance-03.jpg',
    ['track-02', 'track-03', 'track-07', 'track-01'],
  ),
  playlist(
    'playlist-velvet',
    'Velvet Frequencies',
    'Soul, R&B and quiet-storm records for the last hour of the night.',
    '/covers/resonance-02.jpg',
    ['track-05', 'track-06', 'track-04', 'track-08'],
  ),
  playlist(
    'playlist-indie',
    'Indie Việt, After Hours',
    'Guitars turned low, voices turned up. A slow scan of the local underground.',
    '/covers/resonance-06.jpg',
    ['track-03', 'track-06', 'track-01'],
  ),
  playlist(
    'playlist-sunday',
    'Sunday Reset',
    'Warm acoustics and unhurried mornings. No agenda, no skip button.',
    '/covers/resonance-04.jpg',
    ['track-04', 'track-08', 'track-02'],
  ),
  playlist(
    'playlist-monsoon',
    'Neon Monsoon',
    'Club-adjacent electronics for the walk home through the rain.',
    '/covers/resonance-05.png',
    ['track-07', 'track-01', 'track-05'],
  ),
  playlist(
    'playlist-slow-burn',
    'Slow Burn',
    'One long crescendo. Built for focus, mixed for headphones.',
    '/covers/resonance-08.jpg',
    ['track-08', 'track-06', 'track-02'],
  ),
];
