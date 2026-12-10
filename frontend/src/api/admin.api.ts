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
};
