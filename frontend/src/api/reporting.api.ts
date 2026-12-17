import { http } from './http';

export type ReportCategory =
  | 'COPYRIGHT_INFRINGEMENT'
  | 'UNAUTHORIZED_UPLOAD'
  | 'INCORRECT_ARTIST_ATTRIBUTION'
  | 'INCORRECT_METADATA'
  | 'DUPLICATE_TRACK'
  | 'BROKEN_AUDIO'
  | 'INAPPROPRIATE_CONTENT'
  | 'SPAM_MISLEADING'
  | 'OTHER';

export type ReportStatus =
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'RESOLVED'
  | 'REJECTED'
  | 'DISMISSED';

export interface ReportCategoryOption {
  value: ReportCategory;
  label: string;
  description: string;
  requiresRightsInfo?: boolean;
}

export const REPORT_CATEGORY_OPTIONS: ReportCategoryOption[] = [
  {
    value: 'COPYRIGHT_INFRINGEMENT',
    label: 'Copyright infringement',
    description: 'Uses copyrighted music or recordings without permission.',
    requiresRightsInfo: true,
  },
  {
    value: 'UNAUTHORIZED_UPLOAD',
    label: 'Unauthorized music upload',
    description: 'Uploaded by someone without rights or artist authorization.',
    requiresRightsInfo: true,
  },
  {
    value: 'INCORRECT_ARTIST_ATTRIBUTION',
    label: 'Incorrect artist attribution',
    description: 'Credited to the wrong artist or collaborator.',
  },
  {
    value: 'INCORRECT_METADATA',
    label: 'Incorrect song metadata',
    description: 'Wrong title, album, cover art, or genre information.',
  },
  {
    value: 'DUPLICATE_TRACK',
    label: 'Duplicate track',
    description: 'Exact duplicate of another track already on Resonance.',
  },
  {
    value: 'BROKEN_AUDIO',
    label: 'Broken or corrupted audio',
    description: 'Audio fails to play, cuts off early, or is severely distorted.',
  },
  {
    value: 'INAPPROPRIATE_CONTENT',
    label: 'Inappropriate or offensive content',
    description: 'Contains hateful, abusive, or prohibited content.',
  },
  {
    value: 'SPAM_MISLEADING',
    label: 'Spam or misleading content',
    description: 'Misleading audio, spam, or deceptive listing.',
  },
  {
    value: 'OTHER',
    label: 'Other',
    description: 'Another issue not listed above (please describe).',
  },
];

export interface SubmitReportPayload {
  category: ReportCategory;
  description?: string;
  rightsClaimInfo?: {
    relationship?: string;
    originalWorkRef?: string;
    statement?: string;
  };
}

export interface MediaDeliveryMetrics {
  cdnConfigured: boolean;
  cdnBaseUrl: string | null;
  cloudflarePurgeEnabled: boolean;
  storage: {
    bucket: string;
    totalTracks: number;
    totalAudioBytes: number;
  };
  counters: {
    uploadSuccessCount: number;
    uploadFailureCount: number;
    audioDeliveryErrors: number;
    imageDeliveryErrors: number;
    cachePurgeRequests: number;
    cachePurgeUrlsCount: number;
    cachePurgeFailures: number;
    lastPurgeAt: string | null;
  };
}

export const reportingApi = {
  // User endpoints
  submitTrackReport: (trackId: string, payload: SubmitReportPayload) =>
    http
      .post(`/api/tracks/${encodeURIComponent(trackId)}/reports`, payload)
      .then((res) => res.data),

  getMyReports: () => http.get('/api/users/me/reports').then((res) => res.data),

  // Admin endpoints
  getAdminAnalytics: () =>
    http.get('/api/admin/music-reports/analytics').then((res) => res.data),

  listAdminReports: (params?: {
    search?: string;
    category?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: 'asc' | 'desc';
    page?: number;
    limit?: number;
  }) => http.get('/api/admin/music-reports', { params }).then((res) => res.data),

  getAdminReportDetail: (id: string) =>
    http.get(`/api/admin/music-reports/${encodeURIComponent(id)}`).then((res) => res.data),

  updateReportStatus: (
    id: string,
    payload: {
      status: ReportStatus;
      internalNote?: string;
      resolutionSummary?: string;
      notifyArtist?: boolean;
      artistMessage?: string;
    },
  ) =>
    http
      .patch(`/api/admin/music-reports/${encodeURIComponent(id)}/status`, payload)
      .then((res) => res.data),

  addInternalNote: (id: string, note: string) =>
    http
      .post(`/api/admin/music-reports/${encodeURIComponent(id)}/notes`, { note })
      .then((res) => res.data),

  executeModerationAction: (
    id: string,
    payload: {
      actionType:
        | 'REQUEST_INFO'
        | 'DISABLE_TRACK'
        | 'RESTORE_TRACK'
        | 'REMOVE_TRACK'
        | 'DISMISS_DUPLICATE'
        | 'RESOLVE'
        | 'REJECT';
      reason?: string;
      internalNote?: string;
      artistMessage?: string;
    },
  ) =>
    http
      .post(`/api/admin/music-reports/${encodeURIComponent(id)}/actions`, payload)
      .then((res) => res.data),

  // Artist endpoints (never expose reporter identity or internal notes)
  listArtistReports: () => http.get('/api/artist/reports').then((res) => res.data),

  getArtistReportDetail: (id: string) =>
    http.get(`/api/artist/reports/${encodeURIComponent(id)}`).then((res) => res.data),

  markArtistNotificationRead: (notificationId: string) =>
    http
      .post(`/api/artist/reports/notifications/${encodeURIComponent(notificationId)}/read`)
      .then((res) => res.data),

  // Admin Media CDN metrics
  getMediaDeliveryMetrics: (): Promise<MediaDeliveryMetrics> =>
    http.get('/api/admin/media/metrics').then((res) => res.data),

  reportMediaDeliveryError: (mediaType: 'audio' | 'image') =>
    http.post('/api/media/delivery-error', { mediaType }).catch(() => {}),
};
