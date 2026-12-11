import { http } from './http';

export interface DashboardStats {
  totalUsers: number;
  totalArtists: number;
  totalTracks: number;
  totalRevenue: number;
  revenueGrowth: number;
  userGrowth: number;
  monthlyRevenue: { month: string; amount: number }[];
}

export interface ModerationItem {
  id: string;
  type: string;
  title: string;
  artist: string;
  reason: string;
  status: string;
}

export interface AdminArtistApplication {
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
  applicantUsername: string;
  applicantEmail: string;
  applicantRole: string;
  applicantName?: string | null;
  applicantAvatarUrl?: string | null;
}

export const adminApi = {
  getStats: (): Promise<DashboardStats> =>
    http.get('/admin/stats').then((res) => res.data),

  getUsers: (): Promise<any[]> =>
    http.get('/admin/users').then((res) => (Array.isArray(res.data) ? res.data : [])),

  getArtists: (): Promise<any[]> =>
    http.get('/admin/artists').then((res) => (Array.isArray(res.data) ? res.data : [])),

  getTracks: (): Promise<any[]> =>
    http.get('/track').then((res) => (Array.isArray(res.data) ? res.data : [])),

  getCatalog: (): Promise<{
    users: any[];
    artists: any[];
    tracksCount: number;
    albumsCount: number;
  }> => http.get('/admin/catalog').then((res) => res.data),

  deleteUser: (id: string): Promise<any> =>
    http.delete(`/admin/users/${encodeURIComponent(id)}`).then((res) => res.data),

  updateUserRole: (id: string, role: string, isVerified: boolean): Promise<any> =>
    http.put(`/admin/users/${encodeURIComponent(id)}`, { role, isVerified }).then((res) => res.data),

  deleteArtist: (id: string): Promise<any> =>
    http.delete(`/admin/artists/${encodeURIComponent(id)}`).then((res) => res.data),

  deleteTrack: (id: string): Promise<any> =>
    http.delete(`/admin/tracks/${encodeURIComponent(id)}`).then((res) => res.data),

  getModerationQueue: (): Promise<ModerationItem[]> =>
    http.get('/admin/moderation/queue').then((res) => (Array.isArray(res.data) ? res.data : [])),

  handleModerationAction: (id: string, action: 'approved' | 'rejected'): Promise<any> =>
    http.post('/admin/moderation/action', { id, action }).then((res) => res.data),

  getArtistApplications: (status = 'all'): Promise<AdminArtistApplication[]> =>
    http
      .get(`/admin/artist-applications?status=${encodeURIComponent(status)}`)
      .then((res) => (Array.isArray(res.data) ? res.data : [])),

  reviewArtistApplication: (
    id: string,
    action: 'approve' | 'reject',
    reviewNotes?: string,
  ): Promise<{ application: AdminArtistApplication; artist: any; message: string }> =>
    http
      .post(`/admin/artist-applications/${encodeURIComponent(id)}/review`, {
        action,
        review_notes: reviewNotes || undefined,
      })
      .then((res) => res.data),

  listBackups: (): Promise<{ backups: any[]; retentionPolicy: any }> =>
    http.get('/api/admin/backups').then((res) => res.data),

  createBackup: (): Promise<{ backup: any }> =>
    http.post('/api/admin/backups').then((res) => res.data),

  verifyBackup: (id: string): Promise<{
    backupId: string;
    verified: boolean;
    ciphertextMatches: boolean;
    plaintextMatches: boolean;
    decryptedBytes: number;
  }> =>
    http
      .post(`/api/admin/backups/${encodeURIComponent(id)}/verify`)
      .then((res) => res.data),
};
