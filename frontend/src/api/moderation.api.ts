import { http } from './http';

export interface PermissionCatalogItem {
  code: string;
  group: string;
  label: string;
  description: string;
  defaultForModerator: boolean;
}

export interface RbacMeResponse {
  userId: string;
  role: 'listener' | 'artist' | 'moderator' | 'admin' | string;
  isSuspended: boolean;
  permissions: string[];
  catalog: PermissionCatalogItem[];
}

export interface ModeratorOverviewResponse {
  kpis: {
    pendingReports: number;
    underReviewReports: number;
    pendingTrackReviews: number;
    assignedTasks: number;
    resolvedReports: number;
    pendingArtistApplications: number;
    suspendedAccounts: number;
    avgResolutionHours: number | null;
  };
  recentActions: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    detailsJson?: Record<string, any>;
    createdAt: string;
  }>;
}

export interface ModeratorReportItem {
  id: string;
  trackId: string;
  trackTitle: string;
  trackCoverUrl?: string | null;
  trackStatus: string;
  artistName: string;
  reporterUsername: string;
  category: string;
  description: string;
  priority: 'low' | 'normal' | 'high' | 'urgent' | string;
  status: string;
  escalatedToAdmin: boolean;
  assignedModeratorId?: string | null;
  assignedModeratorUsername?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface ModeratorTrackItem {
  id: string;
  title: string;
  coverUrl?: string | null;
  audioUrl: string;
  genre?: string | null;
  duration: number;
  status: string;
  artistId: string;
  artistName: string;
  moderationStatus: string;
  moderationReason?: string | null;
  openReportsCount: number;
  createdAt: string;
}

export interface ModeratorPlaylistItem {
  id: string;
  name: string;
  isPublic: boolean;
  status: string;
  ownerUsername: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModeratorUserItem {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  role: string;
  isVerified: boolean;
  isSuspended: boolean;
  suspendedAt?: string | null;
  suspensionReason?: string | null;
  violationsCount: number;
  createdAt: string;
}

export interface AdminModeratorRecord {
  id: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  role: string;
  isSuspended: boolean;
  suspendedAt?: string | null;
  suspensionReason?: string | null;
  effectivePermissions: string[];
  overrides: Array<{ permissionCode: string; effect: 'allow' | 'deny' }>;
  actionsLast30d: number;
  lastActiveAt?: string | null;
  createdAt: string;
}

export const moderationApi = {
  getMyPermissions: async (): Promise<RbacMeResponse> => {
    const res = await http.get('/api/rbac/me');
    return res.data;
  },

  getOverview: async (): Promise<ModeratorOverviewResponse> => {
    const res = await http.get('/api/moderator/overview');
    return res.data;
  },

  listReports: async (params?: {
    search?: string;
    status?: string;
    category?: string;
    priority?: string;
    assignedToMe?: boolean;
    copyrightOnly?: boolean;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: ModeratorReportItem[]; total: number; page: number; pageSize: number }> => {
    const res = await http.get('/api/moderator/reports', { params });
    return res.data;
  },

  getReportDetail: async (id: string): Promise<any> => {
    const res = await http.get(`/api/moderator/reports/${encodeURIComponent(id)}`);
    return res.data;
  },

  assignReportToSelf: async (id: string) => {
    const res = await http.post(`/api/moderator/reports/${encodeURIComponent(id)}/assign`);
    return res.data;
  },

  updateReportStatus: async (id: string, status: string, reason?: string) => {
    const res = await http.patch(`/api/moderator/reports/${encodeURIComponent(id)}/status`, {
      status,
      reason,
    });
    return res.data;
  },

  addReportNote: async (id: string, note: string) => {
    const res = await http.post(`/api/moderator/reports/${encodeURIComponent(id)}/notes`, { note });
    return res.data;
  },

  escalateReport: async (id: string, reason: string) => {
    const res = await http.post(`/api/moderator/reports/${encodeURIComponent(id)}/escalate`, {
      reason,
    });
    return res.data;
  },

  listTracks: async (params?: {
    search?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: ModeratorTrackItem[]; total: number; page: number; pageSize: number }> => {
    const res = await http.get('/api/moderator/tracks', { params });
    return res.data;
  },

  getTrackDetail: async (id: string): Promise<any> => {
    const res = await http.get(`/api/moderator/tracks/${encodeURIComponent(id)}`);
    return res.data;
  },

  reviewTrack: async (
    id: string,
    action: 'approve' | 'reject' | 'request_changes' | 'disable' | 'restore' | 'escalate',
    reason?: string,
  ) => {
    const res = await http.post(`/api/moderator/tracks/${encodeURIComponent(id)}/review`, {
      action,
      reason,
    });
    return res.data;
  },

  listPlaylists: async (params?: {
    search?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: ModeratorPlaylistItem[]; total: number; page: number; pageSize: number }> => {
    const res = await http.get('/api/moderator/playlists', { params });
    return res.data;
  },

  moderatePlaylist: async (id: string, action: 'hide' | 'restore', reason?: string) => {
    const res = await http.post(`/api/moderator/playlists/${encodeURIComponent(id)}/moderate`, {
      action,
      reason,
    });
    return res.data;
  },

  listArtistApplications: async (status = 'all'): Promise<any[]> => {
    const res = await http.get('/api/moderator/artist-applications', { params: { status } });
    return Array.isArray(res.data) ? res.data : [];
  },

  reviewArtistApplication: async (
    id: string,
    action: 'approve' | 'reject',
    reviewNotes?: string,
  ) => {
    const res = await http.post(
      `/api/moderator/artist-applications/${encodeURIComponent(id)}/review`,
      { action, reviewNotes },
    );
    return res.data;
  },

  listUsers: async (params?: {
    search?: string;
    suspendedOnly?: boolean;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: ModeratorUserItem[]; total: number; page: number; pageSize: number }> => {
    const res = await http.get('/api/moderator/users', { params });
    return res.data;
  },

  getUserViolations: async (id: string): Promise<{ user: any; violations: any[] }> => {
    const res = await http.get(`/api/moderator/users/${encodeURIComponent(id)}/violations`);
    return res.data;
  },

  warnUser: async (id: string, reason: string) => {
    const res = await http.post(`/api/moderator/users/${encodeURIComponent(id)}/warn`, { reason });
    return res.data;
  },

  suspendUser: async (id: string, reason: string) => {
    const res = await http.post(`/api/moderator/users/${encodeURIComponent(id)}/suspend`, {
      reason,
    });
    return res.data;
  },

  restoreUser: async (id: string, reason?: string) => {
    const res = await http.post(`/api/moderator/users/${encodeURIComponent(id)}/restore`, {
      reason,
    });
    return res.data;
  },

  getPersonalHistory: async (params?: { page?: number; pageSize?: number }) => {
    const res = await http.get('/api/moderator/history', { params });
    return res.data;
  },

  getAnalytics: async () => {
    const res = await http.get('/api/moderator/analytics');
    return res.data;
  },

  // Admin Moderator & Permission Management APIs
  adminGetPermissionsCatalog: async (): Promise<{
    permissions: PermissionCatalogItem[];
    defaultModeratorPermissions: string[];
  }> => {
    const res = await http.get('/api/admin/moderators/permissions-catalog');
    return res.data;
  },

  adminListModerators: async (): Promise<AdminModeratorRecord[]> => {
    const res = await http.get('/api/admin/moderators');
    return Array.isArray(res.data) ? res.data : [];
  },

  adminAssignModerator: async (userId: string) => {
    const res = await http.post('/api/admin/moderators/assign', { userId });
    return res.data;
  },

  adminRevokeModerator: async (userId: string) => {
    const res = await http.post(`/api/admin/moderators/${encodeURIComponent(userId)}/revoke`);
    return res.data;
  },

  adminUpdateModeratorPermissions: async (
    userId: string,
    payload: { grant?: string[]; revoke?: string[]; resetToDefaults?: boolean },
  ) => {
    const res = await http.put(
      `/api/admin/moderators/${encodeURIComponent(userId)}/permissions`,
      payload,
    );
    return res.data;
  },

  adminSuspendModerator: async (userId: string, reason: string) => {
    const res = await http.post(`/api/admin/moderators/${encodeURIComponent(userId)}/suspend`, {
      reason,
    });
    return res.data;
  },

  adminRestoreModerator: async (userId: string, reason?: string) => {
    const res = await http.post(`/api/admin/moderators/${encodeURIComponent(userId)}/restore`, {
      reason,
    });
    return res.data;
  },

  adminGetModeratorActivity: async (userId: string, params?: { page?: number; pageSize?: number }) => {
    const res = await http.get(`/api/admin/moderators/${encodeURIComponent(userId)}/activity`, {
      params,
    });
    return res.data;
  },
};
