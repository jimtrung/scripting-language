import { http } from './http';

export type DiscountType = 'percentage' | 'fixed';
export type DiscountStatus = 'active' | 'inactive' | 'expired' | 'scheduled' | 'archived';

export interface DiscountRecord {
  id: string;
  code: string;
  description: string;
  discountType: DiscountType;
  discountValue: number;
  minPurchaseAmount: number;
  maxDiscountAmount: number | null;
  maxTotalRedemptions: number | null;
  maxRedemptionsPerUser: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  isActive: boolean;
  isArchived: boolean;
  firstTimeOnly: boolean;
  applicableProducts: string[];
  createdBy: string | null;
  creatorUsername: string | null;
  status: DiscountStatus;
  usageCount: number;
  reservedCount: number;
  totalDiscountGranted: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiscountRedemptionRecord {
  id: string;
  discountId: string;
  userId: string;
  username: string | null;
  email: string | null;
  paymentId: string | null;
  paymentReference: string | null;
  paymentProvider: string | null;
  paymentStatus: string | null;
  status: 'reserved' | 'confirmed' | 'released' | 'expired';
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
  currency: string;
  reservedAt: string;
  reservationExpiresAt: string;
  confirmedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  createdAt: string;
}

export interface DiscountAnalyticsSummary {
  totalCodes: number;
  activeCodes: number;
  expiredCodes: number;
  archivedCodes: number;
  confirmedRedemptions: number;
  activeReservations: number;
  releasedOrExpired: number;
  totalDiscountGranted: number;
  totalRevenueAfterDiscount: number;
  topCodes: Array<{
    id: string;
    code: string;
    discountType: DiscountType;
    discountValue: number;
    redemptions: number;
    totalDiscountGranted: number;
  }>;
  dailyTrend: Array<{
    date: string;
    redemptions: number;
    discountGranted: number;
  }>;
}

export interface DiscountValidationResult {
  valid: boolean;
  discountId: string;
  code: string;
  description: string;
  discountType: DiscountType;
  discountValue: number;
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
  currency: string;
  planCode: string;
}

export interface AvailableDiscountItem {
  id: string;
  code: string;
  description: string;
  discountType: DiscountType;
  discountValue: number;
  minPurchaseAmount: number;
  maxDiscountAmount: number | null;
  expiresAt: string | null;
  firstTimeOnly: boolean;
  applicableProducts: string[];
  estimatedDiscount: number;
  estimatedFinalAmount: number;
}

export interface DiscountMutationPayload {
  code?: string;
  description?: string;
  discountType: DiscountType;
  discountValue: number;
  minPurchaseAmount?: number;
  maxDiscountAmount?: number | null;
  maxTotalRedemptions?: number | null;
  maxRedemptionsPerUser?: number | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  isActive?: boolean;
  firstTimeOnly?: boolean;
  applicableProducts?: string[];
}

export const discountApi = {
  // User endpoints
  validateCode: async (payload: {
    code: string;
    billingInterval?: 'monthly' | 'yearly';
    planCode?: string;
  }): Promise<DiscountValidationResult> => {
    const res = await http.post('/api/discounts/validate', payload);
    return res.data;
  },

  getAvailableDiscounts: async (
    billingInterval: 'monthly' | 'yearly' = 'monthly',
  ): Promise<AvailableDiscountItem[]> => {
    const res = await http.get('/api/discounts/available', {
      params: { billingInterval },
    });
    return Array.isArray(res.data) ? res.data : [];
  },

  // Admin endpoints
  adminList: async (params?: {
    search?: string;
    status?: string;
    type?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: DiscountRecord[]; total: number; page: number; pageSize: number }> => {
    const res = await http.get('/api/admin/discounts', { params });
    return res.data;
  },

  adminGetAnalytics: async (): Promise<DiscountAnalyticsSummary> => {
    const res = await http.get('/api/admin/discounts/analytics');
    return res.data;
  },

  adminCreate: async (payload: DiscountMutationPayload): Promise<DiscountRecord> => {
    const res = await http.post('/api/admin/discounts', payload);
    return res.data;
  },

  adminBulkGenerate: async (
    payload: DiscountMutationPayload & { prefix?: string; count: number; length?: number },
  ): Promise<{ generated: number; items: DiscountRecord[] }> => {
    const res = await http.post('/api/admin/discounts/bulk', payload);
    return res.data;
  },

  adminUpdate: async (
    id: string,
    payload: Partial<DiscountMutationPayload>,
  ): Promise<DiscountRecord> => {
    const res = await http.patch(`/api/admin/discounts/${encodeURIComponent(id)}`, payload);
    return res.data;
  },

  adminDeleteOrArchive: async (
    id: string,
  ): Promise<{ id: string; code: string; action: 'deleted' | 'archived'; message: string }> => {
    const res = await http.delete(`/api/admin/discounts/${encodeURIComponent(id)}`);
    return res.data;
  },

  adminGetRedemptions: async (
    id: string,
    params?: { page?: number; pageSize?: number; status?: string },
  ): Promise<{
    discount: { id: string; code: string };
    items: DiscountRedemptionRecord[];
    total: number;
    page: number;
    pageSize: number;
  }> => {
    const res = await http.get(`/api/admin/discounts/${encodeURIComponent(id)}/redemptions`, {
      params,
    });
    return res.data;
  },

  adminExportCsv: async (): Promise<string> => {
    const res = await http.get('/api/admin/discounts/export', {
      responseType: 'text',
    });
    return typeof res.data === 'string' ? res.data : String(res.data ?? '');
  },
};
