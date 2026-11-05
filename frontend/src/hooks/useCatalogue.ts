import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '../store/store';
import { setHomeData } from '../store/homeDataSlice';
import { playlistApi, mapPlaylistDTOToPlaylist } from '../api/playlist.api';
import { trackApi } from '../api/track.api';
import { artistApi } from '../api/artist.api';
import type { Playlist, Track, UserProfile } from '../types';
import { demoPlaylists, demoTracks, demoArtists } from '../data/dashboardFallback';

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
 * Real API data always wins. When the database is empty or the request fails
 * the local demo catalogue keeps screens complete. The first caller triggers
 * the fetch; subsequent callers consume the shared Redux cache.
 */
export const useCatalogue = (): Catalogue => {
  const dispatch = useDispatch();
  const {
    playlists: dbPlaylists,
    tracks: dbTracks,
    artists: dbArtists,
    hasLoaded,
  } = useSelector((state: RootState) => state.homeData);

  useEffect(() => {
    if (hasLoaded) return;

    Promise.all([playlistApi.getAll(), trackApi.getAll(), artistApi.getArtists()])
      .then(([playlistDtos, trackDtos, artistDtos]) => {
        const mappedPlaylists = playlistDtos.map(mapPlaylistDTOToPlaylist);
        const mappedTracks = trackDtos as unknown as Track[];
        const mappedArtists = artistDtos.map((artist) => ({
          id: artist.id,
          username: artist.username || artist.name.toLowerCase().replace(/\s+/g, ''),
          name: artist.name,
          avatar: artist.avatarUrl,
          role: 'artist' as const,
        }));

        dispatch(
          setHomeData({
            playlists: mappedPlaylists,
            tracks: mappedTracks,
            artists: mappedArtists,
          }),
        );
      })
      .catch(console.error);
  }, [dispatch, hasLoaded]);

  const cataloguePlaylists = (
    dbPlaylists.length > 0 ? dbPlaylists : demoPlaylists
  ) as PlaylistWithTracks[];
  const catalogueTracks: Track[] = dbTracks.length > 0 ? dbTracks : demoTracks;
  const catalogueArtists: UserProfile[] = dbArtists.length > 0 ? dbArtists : demoArtists;

  const playlists = cataloguePlaylists.map((playlist) => ({
    ...playlist,
    tracksData:
      playlist.tracksData && playlist.tracksData.length > 0
        ? playlist.tracksData
        : catalogueTracks.filter((track) => playlist.trackIds?.includes(track.id)),
  }));

  return { playlists, tracks: catalogueTracks, artists: catalogueArtists, hasLoaded };
};
