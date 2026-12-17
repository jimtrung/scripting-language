import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { Track } from '@/types';

const AUTOPLAY_STORAGE_KEY = 'resonance_autoplay';

function getInitialAutoplay(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(AUTOPLAY_STORAGE_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    }
  } catch {
    // Ignore storage errors
  }
  return true;
}

export interface PlayerState {
  currentTrack: Track | null;
  isPlaying: boolean;
  isExpanded: boolean;
  volume: number;
  progress: number;
  duration: number;
  queue: Track[];
  queueIndex: number;
  shuffle: boolean;
  repeat: 'off' | 'one' | 'all';
  autoplay: boolean;
  isLoading: boolean;
  activePlaylistId: string | null;
}

const initialState: PlayerState = {
  currentTrack: null,
  isPlaying: false,
  isExpanded: false,
  volume: 70,
  progress: 0,
  duration: 0,
  queue: [],
  queueIndex: 0,
  shuffle: false,
  repeat: 'off',
  autoplay: getInitialAutoplay(),
  isLoading: false,
  activePlaylistId: null,
};

export const playerSlice = createSlice({
  name: 'player',
  initialState,
  reducers: {
    setCurrentTrack: (state, action: PayloadAction<Track | null>) => {
      state.currentTrack = action.payload;
      state.progress = 0;
      state.activePlaylistId = null;
      if (action.payload) {
        state.duration = action.payload.duration || 0;
      }
    },
    setActivePlaylistId: (state, action: PayloadAction<string | null>) => {
      state.activePlaylistId = action.payload;
    },
    togglePlay: (state) => {
      state.isPlaying = !state.isPlaying;
    },
    setIsPlaying: (state, action: PayloadAction<boolean>) => {
      state.isPlaying = action.payload;
    },
    toggleExpanded: (state) => {
      state.isExpanded = !state.isExpanded;
    },
    setIsExpanded: (state, action: PayloadAction<boolean>) => {
      state.isExpanded = action.payload;
    },
    setVolume: (state, action: PayloadAction<number>) => {
      state.volume = Math.max(0, Math.min(100, action.payload));
    },
    setProgress: (state, action: PayloadAction<number>) => {
      state.progress = Math.max(0, Math.min(100, action.payload));
    },
    setDuration: (state, action: PayloadAction<number>) => {
      state.duration = action.payload;
    },
    setQueue: (
      state,
      action: PayloadAction<{ tracks: Track[]; startIndex?: number; playlistId?: string | null }>
    ) => {
      state.queue = action.payload.tracks;
      state.queueIndex = action.payload.startIndex || 0;
      state.currentTrack = action.payload.tracks[state.queueIndex] || null;
      state.activePlaylistId = action.payload.playlistId ?? null;
      state.progress = 0;
      state.duration = state.currentTrack?.duration || 0;
      state.isPlaying = true;
    },
    addToQueue: (state, action: PayloadAction<Track>) => {
      state.queue.push(action.payload);
      if (!state.currentTrack) {
        state.currentTrack = action.payload;
        state.queueIndex = 0;
        state.duration = action.payload.duration || 0;
      }
    },
    playNext: (state) => {
      if (state.queue.length === 0) return;

      if (state.shuffle) {
        state.queueIndex = Math.floor(Math.random() * state.queue.length);
      } else {
        state.queueIndex = (state.queueIndex + 1) % state.queue.length;
      }

      state.currentTrack = state.queue[state.queueIndex] || null;
      state.progress = 0;
      state.duration = state.currentTrack?.duration || 0;
      state.isPlaying = true;
    },
    playPrevious: (state) => {
      if (state.queue.length === 0) return;

      if (state.progress > 5) {
        state.progress = 0;
        return;
      }

      state.queueIndex = (state.queueIndex - 1 + state.queue.length) % state.queue.length;
      state.currentTrack = state.queue[state.queueIndex] || null;
      state.progress = 0;
      state.duration = state.currentTrack?.duration || 0;
      state.isPlaying = true;
    },
    toggleShuffle: (state) => {
      state.shuffle = !state.shuffle;
    },
    toggleRepeat: (state) => {
      const modes: ('off' | 'one' | 'all')[] = ['off', 'all', 'one'];
      const currentIndex = modes.indexOf(state.repeat);
      state.repeat = modes[(currentIndex + 1) % modes.length] as 'off' | 'one' | 'all';
    },
    setIsLoading: (state, action: PayloadAction<boolean>) => {
      state.isLoading = action.payload;
    },
    setAutoplay: (state, action: PayloadAction<boolean>) => {
      state.autoplay = action.payload;
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(AUTOPLAY_STORAGE_KEY, String(action.payload));
        }
      } catch {
        // Ignore storage errors
      }
    },
    toggleAutoplay: (state) => {
      state.autoplay = !state.autoplay;
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(AUTOPLAY_STORAGE_KEY, String(state.autoplay));
        }
      } catch {
        // Ignore storage errors
      }
    },
  },
});

export const {
  setCurrentTrack,
  setActivePlaylistId,
  togglePlay,
  setIsPlaying,
  toggleExpanded,
  setIsExpanded,
  setVolume,
  setProgress,
  setDuration,
  setQueue,
  addToQueue,
  playNext,
  playPrevious,
  toggleShuffle,
  toggleRepeat,
  setIsLoading,
  setAutoplay,
  toggleAutoplay,
} = playerSlice.actions;

// Compatibility aliases
export const nextTrack = playNext;
export const previousTrack = playPrevious;
export const setExpanded = setIsExpanded;

export default playerSlice.reducer;
