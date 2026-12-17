import { http } from './http';

export type BillingInterval = 'monthly' | 'yearly';
export type PaymentProviderType = 'vnpay' | 'bank_transfer' | 'momo';

export interface PlanFeature {
  code: string;
  name: string;
  description?: string;
}

export interface PremiumBillingPlan {
  id: string;
  code: 'premium_monthly' | 'premium_yearly' | string;
  name: string;
  description: string;
  planType: 'premium' | string;
  price: number;
  currency: string;
  billingInterval: BillingInterval;
  durationMonths: number;
  isActive: boolean;
  displayOrder?: number;
  features: PlanFeature[];
}

export interface UserSubscription {
  id: string;
  userId: string;
  planId: string;
  planCode: string;
  planName: string;
  status: 'Pending' | 'Active' | 'Expired' | 'Cancelled' | 'PastDue' | 'Suspended' | string;
  billingInterval: BillingInterval | string;
  amountPaid: number;
  currency: string;
  startDate: string;
  endDate: string;
  nextBillingDate?: string | null;
  cancelledAt?: string | null;
  autoRenew: boolean;
  pendingPlanId?: string | null;
  pendingBillingInterval?: string | null;
  createdAt?: string;
}

export interface EntitlementSummary {
  isPremium: boolean;
  planCode: 'premium' | 'free' | string;
  planName: string;
  billingInterval: BillingInterval | null;
  status: string;
  expiresAt: string | null;
  features: string[];
  maxAudioQuality: string;
  skipLimitPerHour: number | null;
  adsEnabled: boolean;
}

export interface MySubscriptionResponse {
  subscription: UserSubscription | null;
  entitlements: EntitlementSummary;
}

export interface BankTransferInfo {
  mode?: string;
  bankBin?: string;
  bankName?: string;
  accountNo?: string;
  accountName?: string;
  transferContent?: string;
  instructions?: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  username?: string;
  email?: string;
  subscriptionId?: string | null;
  planId: string;
  planCode?: string;
  planName?: string;
  billingInterval: BillingInterval | string;
  provider: PaymentProviderType | string;
  status: 'Pending' | 'Processing' | 'Succeeded' | 'Failed' | 'Cancelled' | 'Expired' | 'Refunded' | 'PartiallyRefunded' | string;
  amount: number;
  originalAmount?: number | null;
  discountAmount?: number;
  discountId?: string | null;
  discountCode?: string | null;
  refundedAmount?: number;
  currency: string;
  referenceCode: string;
  providerOrderId?: string | null;
  providerTransId?: string | null;
  checkoutUrl?: string | null;
  qrCodeUrl?: string | null;
  bankInfo?: BankTransferInfo | null;
  failureReason?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
  createdAt: string;
}

export interface CheckoutResponse {
  activatedImmediately?: boolean;
  subscription?: UserSubscription | null;
  entitlements?: EntitlementSummary | null;
  payment: PaymentRecord;
  plan: PremiumBillingPlan;
  billingInterval: BillingInterval;
  checkoutUrl?: string | null;
  qrCodeUrl?: string | null;
  bankInfo?: BankTransferInfo | null;
  pricing?: {
    originalAmount: number;
    discountAmount: number;
    finalAmount: number;
    discountCode: string | null;
    currency: string;
  };
}

export function formatVnd(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 ₫';
  return `${Math.round(num).toLocaleString('vi-VN')} ₫`;
}

export function computeYearlySavings(
  monthlyPrice: number,
  yearlyPrice: number,
): {
  savedAmount: number;
  savedPercent: number;
  effectiveMonthly: number;
} {
  const yearlyIfMonthly = Number(monthlyPrice || 0) * 12;
  const yearly = Number(yearlyPrice || 0);
  if (yearlyIfMonthly <= 0 || yearly <= 0 || yearly >= yearlyIfMonthly) {
    return { savedAmount: 0, savedPercent: 0, effectiveMonthly: Math.round(yearly / 12) };
  }
  const savedAmount = yearlyIfMonthly - yearly;
  const savedPercent = Math.round((savedAmount / yearlyIfMonthly) * 100);
  return {
    savedAmount,
    savedPercent,
    effectiveMonthly: Math.round(yearly / 12),
  };
}

export const premiumApi = {
  // Subscriptions
  getPlans: async (): Promise<PremiumBillingPlan[]> => {
    const res = await http.get('/api/subscriptions/plans');
    return Array.isArray(res.data) ? res.data : [];
  },

  getMySubscription: async (): Promise<MySubscriptionResponse> => {
    const res = await http.get('/api/subscriptions/me');
    return res.data;
  },

  getSubscriptionHistory: async (): Promise<any[]> => {
    const res = await http.get('/api/subscriptions/history');
    return Array.isArray(res.data) ? res.data : [];
  },

  checkout: async (payload: {
    billingInterval: BillingInterval;
    provider: PaymentProviderType;
    idempotencyKey?: string;
    discountCode?: string;
  }): Promise<CheckoutResponse> => {
    const res = await http.post('/api/subscriptions/checkout', payload);
    return res.data;
  },

  switchBillingInterval: async (payload: {
    billingInterval: BillingInterval;
    provider?: PaymentProviderType;
    idempotencyKey?: string;
    discountCode?: string;
  }): Promise<any> => {
    const res = await http.post('/api/subscriptions/switch-interval', payload);
    return res.data;
  },

  cancel: async (reason?: string): Promise<any> => {
    const res = await http.post('/api/subscriptions/cancel', { reason });
    return res.data;
  },

  reactivate: async (): Promise<any> => {
    const res = await http.post('/api/subscriptions/reactivate');
    return res.data;
  },

  renew: async (payload: {
    billingInterval?: BillingInterval;
    provider: PaymentProviderType;
    idempotencyKey?: string;
    discountCode?: string;
  }): Promise<CheckoutResponse> => {
    const res = await http.post('/api/subscriptions/renew', payload);
    return res.data;
  },

  // Payments
  verifyVnpayReturn: async (params: Record<string, string>): Promise<{
    duplicate?: boolean;
    status?: string;
    payment?: PaymentRecord;
  }> => {
    const res = await http.post('/api/payments/vnpay/ipn', params);
    return res.data;
  },

  getPayment: async (id: string): Promise<PaymentRecord> => {
    const res = await http.get(`/api/payments/${encodeURIComponent(id)}`);
    return res.data;
  },

  getPaymentHistory: async (params?: {
    status?: string;
    provider?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ items: PaymentRecord[]; total: number; page: number; pageSize: number }> => {
    const res = await http.get('/api/payments/history', { params });
    return res.data;
  },

  // Admin Premium APIs
  adminGetPlans: async (): Promise<PremiumBillingPlan[]> => {
    const res = await http.get('/api/admin/plans');
    return Array.isArray(res.data) ? res.data : [];
  },

  adminUpdatePlan: async (
    id: string,
    data: Partial<{
      name: string;
      description: string;
      price: number;
      isActive: boolean;
    }>,
  ): Promise<PremiumBillingPlan> => {
    const res = await http.put(`/api/admin/plans/${encodeURIComponent(id)}`, {
      name: data.name,
      description: data.description,
      price: data.price,
      is_active: data.isActive,
    });
    return res.data;
  },

  adminGetSubscriptions: async (params?: { status?: string; search?: string }): Promise<any[]> => {
    const res = await http.get('/api/admin/subscriptions', { params });
    return Array.isArray(res.data) ? res.data : [];
  },

  adminSuspendSubscription: async (id: string, reason?: string) => {
    const res = await http.post(`/api/admin/subscriptions/${encodeURIComponent(id)}/suspend`, { reason });
    return res.data;
  },

  adminReactivateSubscription: async (id: string) => {
    const res = await http.post(`/api/admin/subscriptions/${encodeURIComponent(id)}/reactivate`);
    return res.data;
  },

  adminGetPayments: async (params?: { status?: string; provider?: string }): Promise<PaymentRecord[]> => {
    const res = await http.get('/api/admin/payments', { params });
    return Array.isArray(res.data) ? res.data : [];
  },

  adminReconcilePayment: async (id: string, notes?: string) => {
    const res = await http.post(`/api/admin/payments/${encodeURIComponent(id)}/reconcile`, { notes });
    return res.data;
  },

  adminRefundPayment: async (id: string, amount?: number, reason?: string) => {
    const res = await http.post(`/api/admin/payments/${encodeURIComponent(id)}/refund`, { amount, reason });
    return res.data;
  },
};
