import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { Playlist, Track, UserProfile } from '@/types';

export interface HomeDataState {
  playlists: Playlist[];
  tracks: Track[];
  artists: UserProfile[];
  hasLoaded: boolean;
}

const initialState: HomeDataState = {
  playlists: [],
  tracks: [],
  artists: [],
  hasLoaded: false,
};

export const homeDataSlice = createSlice({
  name: 'homeData',
  initialState,
  reducers: {
    setHomeData: (
      state,
      action: PayloadAction<{ playlists: Playlist[]; tracks: Track[]; artists: UserProfile[] }>,
    ) => {
      state.playlists = action.payload.playlists;
      state.tracks = action.payload.tracks;
      state.artists = action.payload.artists;
      state.hasLoaded = true;
    },
    addPlaylist: (state, action: PayloadAction<Playlist>) => {
      const exists = state.playlists.some((p) => p.id === action.payload.id);
      if (!exists) {
        state.playlists = [action.payload, ...state.playlists];
      }
    },
    upsertPlaylist: (state, action: PayloadAction<Playlist>) => {
      const idx = state.playlists.findIndex((p) => p.id === action.payload.id);
      if (idx === -1) {
        state.playlists = [action.payload, ...state.playlists];
      } else {
        state.playlists[idx] = action.payload;
      }
    },
    removePlaylist: (state, action: PayloadAction<string>) => {
      state.playlists = state.playlists.filter((p) => p.id !== action.payload);
    },
    clearHomeData: (state) => {
      state.playlists = [];
      state.tracks = [];
      state.artists = [];
      state.hasLoaded = false;
    },
  },
});

export const { setHomeData, addPlaylist, upsertPlaylist, removePlaylist, clearHomeData } =
  homeDataSlice.actions;
export default homeDataSlice.reducer;
