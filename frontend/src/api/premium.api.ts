import { http } from './http';

export interface PlanFeature {
  code: string;
  name: string;
  description?: string;
  config?: Record<string, unknown>;
}

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  description: string;
  planType: 'free' | 'individual' | 'student' | 'family' | string;
  monthlyPrice: number;
  annualPrice: number;
  currency: string;
  billingInterval: string;
  discountPercent: number;
  maxFamilyMembers: number;
  isActive: boolean;
  displayOrder: number;
  features: PlanFeature[];
}

export interface UserSubscription {
  id: string;
  userId: string;
  planId: string;
  planCode: string;
  planName: string;
  planType: string;
  status: 'Pending' | 'Active' | 'Expired' | 'Cancelled' | 'PastDue' | 'Suspended' | string;
  billingInterval: 'monthly' | 'annual' | string;
  amountPaid: number;
  currency: string;
  startDate: string;
  endDate: string;
  nextBillingDate?: string | null;
  cancelledAt?: string | null;
  autoRenew: boolean;
  paymentProvider?: string | null;
  pendingPlanId?: string | null;
  createdAt?: string;
}

export interface EntitlementSummary {
  isPremium: boolean;
  source: 'direct' | 'family' | 'free';
  planCode: string;
  planName: string;
  planType: string;
  status: string;
  expiresAt: string | null;
  features: string[];
  featureConfigs: Record<string, Record<string, unknown>>;
}

export interface MySubscriptionResponse {
  subscription: UserSubscription | null;
  entitlements: EntitlementSummary;
}

export interface BankTransferInfo {
  bankBin: string;
  bankName: string;
  accountNo: string;
  accountName: string;
  amount: number;
  referenceCode: string;
  transferContent: string;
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
  billingInterval: string;
  provider: 'momo' | 'bank_transfer' | string;
  status: 'Pending' | 'Processing' | 'Succeeded' | 'Failed' | 'Cancelled' | 'Expired' | 'Refunded' | 'PartiallyRefunded' | string;
  amount: number;
  refundedAmount?: number;
  currency: string;
  referenceCode: string;
  providerOrderId?: string | null;
  providerTransactionId?: string | null;
  checkoutUrl?: string | null;
  qrCodeUrl?: string | null;
  bankInfo?: BankTransferInfo | null;
  failureReason?: string | null;
  expiresAt?: string | null;
  paidAt?: string | null;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface CheckoutResponse {
  payment: PaymentRecord;
  plan: SubscriptionPlan;
  billingInterval: string;
  checkoutUrl?: string | null;
  qrCodeUrl?: string | null;
  bankInfo?: BankTransferInfo | null;
}

export interface FamilyMemberRecord {
  id: string;
  userId: string;
  username: string;
  email: string;
  avatarUrl?: string | null;
  role: 'owner' | 'member';
  joinedAt: string;
}

export interface FamilyInvitationRecord {
  id: string;
  inviteeEmail: string;
  token?: string;
  status: string;
  expiresAt: string;
  createdAt: string;
}

export interface FamilyDetails {
  family: {
    id: string;
    name: string;
    ownerId: string;
    maxMembers: number;
    myRole: 'owner' | 'member';
    createdAt: string;
  } | null;
  members: FamilyMemberRecord[];
  invitations: FamilyInvitationRecord[];
}

export interface StudentVerificationRecord {
  id: string;
  userId?: string;
  username?: string;
  email?: string;
  schoolName: string;
  studentIdNumber?: string | null;
  studentEmail?: string | null;
  documentUrl?: string | null;
  status: 'Pending' | 'Verified' | 'Rejected' | 'Expired' | string;
  rejectionReason?: string | null;
  reviewedAt?: string | null;
  verifiedUntil?: string | null;
  createdAt: string;
}

export function formatVnd(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 ₫';
  return `${Math.round(num).toLocaleString('vi-VN')} ₫`;
}

export function computeAnnualSavings(plan: Pick<SubscriptionPlan, 'monthlyPrice' | 'annualPrice'>): {
  savedAmount: number;
  savedPercent: number;
  effectiveMonthly: number;
} {
  const yearlyIfMonthly = Number(plan.monthlyPrice || 0) * 12;
  const annual = Number(plan.annualPrice || 0);
  if (yearlyIfMonthly <= 0 || annual <= 0 || annual >= yearlyIfMonthly) {
    return { savedAmount: 0, savedPercent: 0, effectiveMonthly: Math.round(annual / 12) };
  }
  const savedAmount = yearlyIfMonthly - annual;
  const savedPercent = Math.round((savedAmount / yearlyIfMonthly) * 100);
  return {
    savedAmount,
    savedPercent,
    effectiveMonthly: Math.round(annual / 12),
  };
}

export const premiumApi = {
  // Subscriptions
  getPlans: async (): Promise<SubscriptionPlan[]> => {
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
    planCode: string;
    billingInterval: 'monthly' | 'annual';
    provider: 'momo' | 'bank_transfer';
    idempotencyKey?: string;
  }): Promise<CheckoutResponse> => {
    const res = await http.post('/api/subscriptions/checkout', payload);
    return res.data;
  },

  upgrade: async (payload: {
    planCode: string;
    billingInterval: 'monthly' | 'annual';
    provider: 'momo' | 'bank_transfer';
    idempotencyKey?: string;
  }): Promise<CheckoutResponse> => {
    const res = await http.post('/api/subscriptions/upgrade', payload);
    return res.data;
  },

  downgrade: async (planCode: string): Promise<{ message: string; effectiveDate?: string }> => {
    const res = await http.post('/api/subscriptions/downgrade', { planCode });
    return res.data;
  },

  cancel: async (reason?: string): Promise<UserSubscription> => {
    const res = await http.post('/api/subscriptions/cancel', { reason });
    return res.data;
  },

  reactivate: async (): Promise<UserSubscription> => {
    const res = await http.post('/api/subscriptions/reactivate');
    return res.data;
  },

  renew: async (payload: {
    billingInterval?: 'monthly' | 'annual';
    provider: 'momo' | 'bank_transfer';
    idempotencyKey?: string;
  }): Promise<CheckoutResponse> => {
    const res = await http.post('/api/subscriptions/renew', payload);
    return res.data;
  },

  // Payments
  getPayment: async (id: string): Promise<PaymentRecord> => {
    const res = await http.get(`/api/payments/${encodeURIComponent(id)}`);
    return res.data;
  },

  getPaymentHistory: async (params?: {
    status?: string;
    provider?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: PaymentRecord[]; total: number; page: number; limit: number }> => {
    const res = await http.get('/api/payments/history', { params });
    return res.data;
  },

  // Family
  createFamily: async (name?: string) => {
    const res = await http.post('/api/families', { name });
    return res.data;
  },

  getMyFamily: async (): Promise<FamilyDetails> => {
    const res = await http.get('/api/families/me');
    return res.data;
  },

  inviteFamilyMember: async (email: string): Promise<FamilyInvitationRecord> => {
    const res = await http.post('/api/families/invitations', { email });
    return res.data;
  },

  acceptFamilyInvitation: async (token: string) => {
    const res = await http.post('/api/families/invitations/accept', { token });
    return res.data;
  },

  removeFamilyMember: async (userId: string) => {
    const res = await http.delete(`/api/families/members/${encodeURIComponent(userId)}`);
    return res.data;
  },

  leaveFamily: async () => {
    const res = await http.post('/api/families/leave');
    return res.data;
  },

  // Student Verification
  submitStudentVerification: async (formData: FormData): Promise<StudentVerificationRecord> => {
    const res = await http.post('/api/student-verifications', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  getMyStudentVerification: async (): Promise<{
    latest: StudentVerificationRecord | null;
    history: StudentVerificationRecord[];
  }> => {
    const res = await http.get('/api/student-verifications/me');
    return res.data;
  },

  // Admin Premium APIs
  adminGetPlans: async (): Promise<SubscriptionPlan[]> => {
    const res = await http.get('/api/admin/plans');
    return Array.isArray(res.data) ? res.data : [];
  },

  adminUpdatePlan: async (id: string, data: Partial<{
    name: string;
    description: string;
    monthlyPrice: number;
    annualPrice: number;
    discountPercent: number;
    maxFamilyMembers: number;
    isActive: boolean;
    displayOrder: number;
  }>): Promise<SubscriptionPlan> => {
    const res = await http.put(`/api/admin/plans/${encodeURIComponent(id)}`, {
      name: data.name,
      description: data.description,
      monthly_price: data.monthlyPrice,
      annual_price: data.annualPrice,
      discount_percent: data.discountPercent,
      max_family_members: data.maxFamilyMembers,
      is_active: data.isActive,
      display_order: data.displayOrder,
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

  adminGetStudentVerifications: async (status?: string): Promise<StudentVerificationRecord[]> => {
    const res = await http.get('/api/admin/student-verifications', {
      params: status && status !== 'all' ? { status } : undefined,
    });
    return Array.isArray(res.data) ? res.data : [];
  },

  adminApproveStudentVerification: async (id: string, notes?: string) => {
    const res = await http.post(`/api/admin/student-verifications/${encodeURIComponent(id)}/approve`, { notes });
    return res.data;
  },

  adminRejectStudentVerification: async (id: string, reason: string) => {
    const res = await http.post(`/api/admin/student-verifications/${encodeURIComponent(id)}/reject`, { reason });
    return res.data;
  },
};
