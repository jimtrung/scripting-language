import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { ContextMenuItem, Track } from '@/types';

export interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  type: string;
  targetId: string;
  items: ContextMenuItem[];
}

export interface UserPlaylist {
  id: string;
  name: string;
  trackIds: string[];
}

export interface UIState {
  theme: 'dark' | 'light';
  contextMenu: ContextMenuState;
  sidebarCollapsed: boolean;
  likedSongIds: string[];
  userPlaylists: UserPlaylist[];
  searchQuery: string;
  activeSearchFilter: string;
  premiumGateTrack: Track | null;
  reportTrackTarget: Track | null;
}

const THEME_STORAGE_KEY = 'resonance_theme';

function applyThemeToDocument(theme: 'dark' | 'light') {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#F3F1EA' : '#0B0B0D');
    }
  }
}

function getInitialTheme(): 'dark' | 'light' {
  let saved: 'dark' | 'light' = 'dark';
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'light' || stored === 'dark') {
        saved = stored;
      }
    }
  } catch {
    // Ignore storage errors (e.g. private browsing)
  }
  applyThemeToDocument(saved);
  return saved;
}

function persistTheme(theme: 'dark' | 'light') {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage errors
  }
  applyThemeToDocument(theme);
}

const initialState: UIState = {
  theme: getInitialTheme(),
  contextMenu: {
    isOpen: false,
    x: 0,
    y: 0,
    type: '',
    targetId: '',
    items: [],
  },
  sidebarCollapsed: false,
  likedSongIds: [],
  userPlaylists: [],
  searchQuery: '',
  activeSearchFilter: 'all',
  premiumGateTrack: null,
  reportTrackTarget: null,
};

export const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    setTheme: (state, action: PayloadAction<'dark' | 'light'>) => {
      state.theme = action.payload;
      persistTheme(action.payload);
    },
    toggleTheme: (state) => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      persistTheme(state.theme);
    },
    openContextMenu: (
      state,
      action: PayloadAction<{ x: number; y: number; type: string; targetId: string; items?: ContextMenuItem[] }>
    ) => {
      state.contextMenu = {
        isOpen: true,
        x: action.payload.x,
        y: action.payload.y,
        type: action.payload.type,
        targetId: action.payload.targetId,
        items: action.payload.items || [],
      };
    },
    closeContextMenu: (state) => {
      state.contextMenu.isOpen = false;
    },
    toggleSidebar: (state) => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
    },
    setLikedSongIds: (state, action: PayloadAction<string[]>) => {
      state.likedSongIds = action.payload;
    },
    toggleLike: (state, action: PayloadAction<string>) => {
      const trackId = action.payload;
      const index = state.likedSongIds.indexOf(trackId);
      if (index === -1) {
        state.likedSongIds.push(trackId);
      } else {
        state.likedSongIds.splice(index, 1);
      }
    },
    addToPlaylist: (state, action: PayloadAction<{ playlistId: string; trackId: string }>) => {
      const { playlistId, trackId } = action.payload;
      const playlist = state.userPlaylists.find((p) => p.id === playlistId);
      if (playlist && !playlist.trackIds.includes(trackId)) {
        playlist.trackIds.push(trackId);
      }
    },
    createUserPlaylist: (state, action: PayloadAction<{ name: string }>) => {
      state.userPlaylists.push({
        id: `up${Date.now()}`,
        name: action.payload.name,
        trackIds: [],
      });
    },
    setSearchQuery: (state, action: PayloadAction<string>) => {
      state.searchQuery = action.payload;
    },
    setActiveSearchFilter: (state, action: PayloadAction<string>) => {
      state.activeSearchFilter = action.payload;
    },
    openPremiumGate: (state, action: PayloadAction<Track>) => {
      state.premiumGateTrack = action.payload;
    },
    closePremiumGate: (state) => {
      state.premiumGateTrack = null;
    },
    openReportTrackModal: (state, action: PayloadAction<Track>) => {
      state.reportTrackTarget = action.payload;
    },
    closeReportTrackModal: (state) => {
      state.reportTrackTarget = null;
    },
  },
});

export const {
  setTheme,
  toggleTheme,
  openContextMenu,
  closeContextMenu,
  toggleSidebar,
  setLikedSongIds,
  toggleLike,
  addToPlaylist,
  createUserPlaylist,
  setSearchQuery,
  setActiveSearchFilter,
  openPremiumGate,
  closePremiumGate,
  openReportTrackModal,
  closeReportTrackModal,
} = uiSlice.actions;

export default uiSlice.reducer;

