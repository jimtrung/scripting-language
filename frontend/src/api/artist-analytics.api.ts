import { http } from './http';

export type ArtistRangePreset = '7d' | '30d' | '90d' | '12m' | 'custom';
export type ArtistGranularity = 'day' | 'week' | 'month';

export interface ArtistAnalyticsQuery {
  range?: ArtistRangePreset;
  startDate?: string;
  endDate?: string;
  granularity?: ArtistGranularity;
}

export interface MetricComparison {
  value: number;
  previous: number;
  changePercent: number | null;
  hasComparison: boolean;
  trend: 'up' | 'down' | 'flat';
  lifetime?: number;
}

export interface ArtistOverviewResponse {
  artist: {
    id: string;
    name: string;
    avatarUrl?: string | null;
  };
  range: {
    preset: string;
    start: string;
    end: string;
  };
  kpis: {
    lifetimePlays?: number;
    totalPlays: MetricComparison;
    qualifiedPlays: MetricComparison;
    uniqueListeners: MetricComparison;
    anonymousSessions: number;
    playsToday: number;
    playsLast7Days: number;
    playsLast30Days: number;
    publishedTracks: number;
    totalTracks: number;
    totalLikes: MetricComparison;
    totalPlaylistAdditions: MetricComparison;
    followersCount: number;
    averageListeningDuration: number;
    completionRate: number;
    skipRate: number;
  };
  metricDefinitions: Record<string, string>;
}

export interface ArtistTrackPerformanceItem {
  id: string;
  title: string;
  coverUrl?: string | null;
  genre?: string | null;
  duration: number;
  status: 'published' | 'hidden' | 'removed' | string;
  isPremiumOnly: boolean;
  releaseDate: string;
  totalPlays: number;
  playEvents: number;
  qualifiedPlays: number;
  recent30dPlays: number;
  uniqueListeners: number;
  anonymousSessions: number;
  likes: number;
  playlistAdditions: number;
  averageListeningDuration: number;
  completionRate: number;
  skipRate: number;
}

export interface ArtistTracksResponse {
  items: ArtistTrackPerformanceItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ArtistTrackDetailResponse {
  track: {
    id: string;
    title: string;
    coverUrl?: string | null;
    genre?: string | null;
    duration: number;
    status: string;
    isPremiumOnly: boolean;
    releaseDate: string;
    lifetimePlays: number;
  };
  range: {
    preset: string;
    start: string;
    end: string;
  };
  metrics: {
    totalPlayEvents: MetricComparison;
    qualifiedPlays: MetricComparison;
    uniqueListeners: MetricComparison;
    anonymousSessions: number;
    totalListeningTime: number;
    averageListeningDuration: number;
    completionRate: number;
    skipRate: number;
    likes: MetricComparison;
    playlistAdditions: MetricComparison;
  };
  metricDefinitions: Record<string, string>;
}

export interface ArtistTrackTimelinePoint {
  bucket: string;
  totalPlays: number;
  qualifiedPlays: number;
  uniqueListeners: number;
  anonymousSessions: number;
  listeningTime: number;
  likes: number;
  playlistAdditions: number;
  completedPlays: number;
  skippedPlays: number;
}

export interface ArtistTrackTimelineResponse {
  trackId: string;
  range: {
    preset: string;
    start: string;
    end: string;
    granularity: ArtistGranularity;
  };
  series: ArtistTrackTimelinePoint[];
}

export interface ArtistEngagementResponse {
  range: {
    preset: string;
    start: string;
    end: string;
  };
  summary: {
    likes: number;
    playlistAdditions: number;
    qualifiedPlays: number;
    totalPlayEvents: number;
    uniqueListeners: number;
    anonymousSessions: number;
    averageListeningDuration: number;
    completionRate: number;
    skipRate: number;
  };
  topEngagedTracks: Array<{
    id: string;
    title: string;
    coverUrl?: string | null;
    qualifiedPlays: number;
    uniqueListeners: number;
    likes: number;
    playlistAdditions: number;
    averageListeningDuration: number;
    completionRate: number;
    skipRate: number;
  }>;
  metricDefinitions: Record<string, string>;
}

export const artistAnalyticsApi = {
  getOverview: async (params?: ArtistAnalyticsQuery): Promise<ArtistOverviewResponse> => {
    const res = await http.get('/api/artist/analytics/overview', { params });
    return res.data;
  },

  getTracks: async (params?: {
    search?: string;
    sort?: 'most_played' | 'most_liked' | 'recent_performance' | 'release_date';
    status?: string;
    releasedAfter?: string;
    releasedBefore?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ArtistTracksResponse> => {
    const res = await http.get('/api/artist/analytics/tracks', { params });
    return res.data;
  },

  getTrackDetail: async (
    trackId: string,
    params?: ArtistAnalyticsQuery,
  ): Promise<ArtistTrackDetailResponse> => {
    const res = await http.get(`/api/artist/analytics/tracks/${encodeURIComponent(trackId)}`, {
      params,
    });
    return res.data;
  },

  getTrackTimeline: async (
    trackId: string,
    params?: ArtistAnalyticsQuery,
  ): Promise<ArtistTrackTimelineResponse> => {
    const res = await http.get(
      `/api/artist/analytics/tracks/${encodeURIComponent(trackId)}/timeline`,
      { params },
    );
    return res.data;
  },

  getEngagement: async (params?: ArtistAnalyticsQuery): Promise<ArtistEngagementResponse> => {
    const res = await http.get('/api/artist/analytics/engagement', { params });
    return res.data;
  },
};
