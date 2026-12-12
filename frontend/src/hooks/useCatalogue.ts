import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '../store/store';
import { setHomeData } from '../store/homeDataSlice';
import { playlistApi, mapPlaylistDTOToPlaylist } from '../api/playlist.api';
import { trackApi } from '../api/track.api';
import { artistApi } from '../api/artist.api';
import { useAuth } from './useAuth';
import type { Playlist, Track, UserProfile } from '../types';

export type PlaylistWithTracks = Playlist & { tracksData?: Track[] };

export interface Catalogue {
  playlists: PlaylistWithTracks[];
  tracks: Track[];
  artists: UserProfile[];
  /** True once the API catalogue request has settled (success or failure). */
  hasLoaded: boolean;
}

/**
 * Shared catalogue loader.
 *
 * Loads real playlists, tracks, and artists directly from the backend API
 * without static/demo fallbacks.
 */
export const useCatalogue = (): Catalogue => {
  const dispatch = useDispatch();
  const { profile } = useAuth();
  const currentUserId = profile?.userId || (profile as any)?.id || null;
  const {
    playlists: dbPlaylists,
    tracks: dbTracks,
    artists: dbArtists,
    hasLoaded,
  } = useSelector((state: RootState) => state.homeData);

  useEffect(() => {
    if (hasLoaded) return;

    Promise.allSettled([
      playlistApi.getAll(),
      trackApi.getAll(),
      artistApi.getArtists(1, 50),
    ]).then(([playlistsRes, tracksRes, artistsRes]) => {
      const playlistDtos =
        playlistsRes.status === 'fulfilled' && Array.isArray(playlistsRes.value)
          ? playlistsRes.value
          : [];
      const trackDtos =
        tracksRes.status === 'fulfilled' && Array.isArray(tracksRes.value)
          ? tracksRes.value
          : [];
      const rawArtists =
        artistsRes.status === 'fulfilled' ? artistsRes.value : [];
      const artistDtos = Array.isArray(rawArtists)
        ? rawArtists
        : Array.isArray((rawArtists as any)?.items)
          ? (rawArtists as any).items
          : [];

      if (playlistsRes.status === 'rejected') {
        console.error('Failed to load playlists:', playlistsRes.reason);
      }
      if (tracksRes.status === 'rejected') {
        console.error('Failed to load tracks:', tracksRes.reason);
      }
      if (artistsRes.status === 'rejected') {
        console.error('Failed to load artists:', artistsRes.reason);
      }

      const mappedPlaylists = playlistDtos.map(mapPlaylistDTOToPlaylist);
      const mappedTracks = trackDtos as unknown as Track[];
      const mappedArtists: UserProfile[] = artistDtos.map((artist: any) => ({
        id: artist.id,
        username:
          artist.username ||
          String(artist.name || 'artist')
            .toLowerCase()
            .replace(/\s+/g, ''),
        name: artist.name,
        avatar: artist.avatarUrl || artist.avatar_url || '',
        role: 'artist' as const,
      }));

      dispatch(
        setHomeData({
          playlists: mappedPlaylists,
          tracks: mappedTracks,
          artists: mappedArtists,
        }),
      );
    });
  }, [dispatch, hasLoaded]);

  const cataloguePlaylists = dbPlaylists as PlaylistWithTracks[];
  const catalogueTracks: Track[] = dbTracks;
  const catalogueArtists: UserProfile[] = dbArtists;

  const playlists = cataloguePlaylists
    .filter((playlist) => {
      const isPublic = (playlist as any).isPublic;
      if (isPublic === false) {
        return Boolean(currentUserId) && playlist.ownerId === currentUserId;
      }
      return true;
    })
    .map((playlist) => ({
      ...playlist,
      tracksData:
        playlist.tracksData && playlist.tracksData.length > 0
          ? playlist.tracksData
          : catalogueTracks.filter((track) => playlist.trackIds?.includes(track.id)),
    }));

  return { playlists, tracks: catalogueTracks, artists: catalogueArtists, hasLoaded };
};
