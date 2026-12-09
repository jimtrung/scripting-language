import { http } from './http';
import * as dto from '../types/track.types';

export interface SearchResponse {
  query: string;
  tracks: Array<dto.TrackDTO>;
  artists: Array<{
    id: string;
    name: string;
    username?: string;
    avatarUrl?: string;
    isVerified?: boolean;
  }>;
  albums: Array<any>;
}

export const trackApi = {
  create: (data: dto.CreateTrackRequest): Promise<dto.Track> =>
    http.post('/track', data).then((res) => res.data),

  getById: (id: string): Promise<dto.Track> =>
    http.get('/track/' + id).then((res) => res.data),

  getAll: (): Promise<Array<dto.TrackDTO>> =>
    http.get('/track').then((res) => res.data),

  updateById: (id: string, data: dto.UploadTrackRequest): Promise<dto.Track> =>
    http.put('/track/' + id, data).then((res) => res.data),

  deleteById: (id: string) =>
    http.delete('/track/' + id).then((res) => res.data),

  search: (q: string): Promise<SearchResponse> =>
    http.get('/search', { params: { q } }).then((res) => res.data),

  getFavorites: (): Promise<Array<dto.TrackDTO>> =>
    http.get('/favorites').then((res) => res.data),

  addFavorite: (trackId: string): Promise<{ success: boolean; trackId: string }> =>
    http.post(`/favorites/${trackId}`).then((res) => res.data),

  removeFavorite: (trackId: string): Promise<{ success: boolean; trackId: string }> =>
    http.delete(`/favorites/${trackId}`).then((res) => res.data),
};
