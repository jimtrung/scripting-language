import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  discountApi,
  type DiscountAnalyticsSummary,
  type DiscountMutationPayload,
  type DiscountRecord,
  type DiscountRedemptionRecord,
  type DiscountType,
} from '../../api/discount.api';
import { formatVnd } from '../../api/premium.api';
import { AdminDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminEmptyState, AdminErrorState, AdminLoadingSkeleton } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { KpiCard, LineAreaChart, formatBucketLabel } from './components/AdminCharts';
import chartStyles from './components/AdminCharts.module.css';
import { badgeClassForTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 15;

interface DiscountFormState {
  id?: string;
  code: string;
  description: string;
  discountType: DiscountType;
  discountValue: string;
  minPurchaseAmount: string;
  maxDiscountAmount: string;
  maxTotalRedemptions: string;
  maxRedemptionsPerUser: string;
  startsAt: string;
  expiresAt: string;
  isActive: boolean;
  firstTimeOnly: boolean;
  applicableProducts: string[];
}

const EMPTY_FORM: DiscountFormState = {
  code: '',
  description: '',
  discountType: 'percentage',
  discountValue: '20',
  minPurchaseAmount: '0',
  maxDiscountAmount: '',
  maxTotalRedemptions: '',
  maxRedemptionsPerUser: '1',
  startsAt: '',
  expiresAt: '',
  isActive: true,
  firstTimeOnly: false,
  applicableProducts: ['premium_monthly', 'premium_yearly'],
};

function toDateInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16);
}

function statusBadgeTone(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (status) {
    case 'active':
    case 'confirmed':
      return 'success';
    case 'scheduled':
    case 'reserved':
      return 'info';
    case 'inactive':
      return 'warning';
    case 'expired':
    case 'released':
      return 'danger';
    default:
      return 'neutral';
  }
}

const AdminDiscountsPage: React.FC = () => {
  const { i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const locale = isVi ? 'vi-VN' : 'en-US';
  const { notify } = useAdminToast();

  const statusLabel = (st: string) => {
    const k = String(st || '').toLowerCase();
    if (!isVi) return st;
    const map: Record<string, string> = {
      active: 'Đang hoạt động',
      inactive: 'Tạm ngưng',
      scheduled: 'Đã lên lịch',
      expired: 'Hết hạn',
      archived: 'Đã lưu trữ',
      confirmed: 'Đã xác nhận',
      reserved: 'Đang giữ chỗ',
      released: 'Đã hủy giữ chỗ',
    };
    return map[k] || st;
  };

  const [discounts, setDiscounts] = useState<DiscountRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');

  const [analytics, setAnalytics] = useState<DiscountAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Modals
  const [formModal, setFormModal] = useState<{ open: boolean; form: DiscountFormState; error: string }>({
    open: false,
    form: EMPTY_FORM,
    error: '',
  });
  const [savingForm, setSavingForm] = useState(false);

  const [bulkModal, setBulkModal] = useState<{
    open: boolean;
    prefix: string;
    count: string;
    length: string;
    discountType: DiscountType;
    discountValue: string;
    minPurchaseAmount: string;
    maxDiscountAmount: string;
    maxTotalRedemptions: string;
    maxRedemptionsPerUser: string;
    expiresAt: string;
    firstTimeOnly: boolean;
    applicableProducts: string[];
    error: string;
  }>({
    open: false,
    prefix: 'RESONANCE',
    count: '10',
    length: '6',
    discountType: 'percentage',
    discountValue: '15',
    minPurchaseAmount: '0',
    maxDiscountAmount: '50000',
    maxTotalRedemptions: '1',
    maxRedemptionsPerUser: '1',
    expiresAt: '',
    firstTimeOnly: false,
    applicableProducts: ['premium_monthly', 'premium_yearly'],
    error: '',
  });
  const [savingBulk, setSavingBulk] = useState(false);

  const [historyModal, setHistoryModal] = useState<{
    open: boolean;
    discount: DiscountRecord | null;
    items: DiscountRedemptionRecord[];
    total: number;
    page: number;
    status: string;
    loading: boolean;
  }>({
    open: false,
    discount: null,
    items: [],
    total: 0,
    page: 1,
    status: '',
    loading: false,
  });

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [listRes, analyticsRes] = await Promise.all([
        discountApi.adminList({
          search: search.trim() || undefined,
          status: statusFilter,
          type: typeFilter,
          page,
          pageSize: PAGE_SIZE,
        }),
        discountApi.adminGetAnalytics(),
      ]);
      setDiscounts(listRes.items || []);
      setTotal(listRes.total || 0);
      setAnalytics(analyticsRes);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load discount management data.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, typeFilter, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, typeFilter]);

  const loadRedemptionHistory = useCallback(
    async (discount: DiscountRecord, targetPage = 1, targetStatus = '') => {
      setHistoryModal((prev) => ({
        ...prev,
        open: true,
        discount,
        page: targetPage,
        status: targetStatus,
        loading: true,
      }));
      try {
        const res = await discountApi.adminGetRedemptions(discount.id, {
          page: targetPage,
          pageSize: 10,
          status: targetStatus || undefined,
        });
        setHistoryModal((prev) => ({
          ...prev,
          items: res.items || [],
          total: res.total || 0,
          loading: false,
        }));
      } catch (err: any) {
        notify(err?.response?.data?.message || 'Failed to load redemption history.', 'error');
        setHistoryModal((prev) => ({ ...prev, loading: false }));
      }
    },
    [notify],
  );

  const openCreateModal = () => {
    setFormModal({ open: true, form: { ...EMPTY_FORM }, error: '' });
  };

  const openEditModal = (d: DiscountRecord) => {
    setFormModal({
      open: true,
      error: '',
      form: {
        id: d.id,
        code: d.code,
        description: d.description || '',
        discountType: d.discountType,
        discountValue: String(d.discountValue),
        minPurchaseAmount: String(d.minPurchaseAmount || 0),
        maxDiscountAmount: d.maxDiscountAmount !== null ? String(d.maxDiscountAmount) : '',
        maxTotalRedemptions: d.maxTotalRedemptions !== null ? String(d.maxTotalRedemptions) : '',
        maxRedemptionsPerUser: d.maxRedemptionsPerUser !== null ? String(d.maxRedemptionsPerUser) : '',
        startsAt: toDateInput(d.startsAt),
        expiresAt: toDateInput(d.expiresAt),
        isActive: d.isActive,
        firstTimeOnly: d.firstTimeOnly,
        applicableProducts: d.applicableProducts?.length
          ? d.applicableProducts
          : ['premium_monthly', 'premium_yearly'],
      },
    });
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const f = formModal.form;
    const code = f.code.trim().toUpperCase();
    if (code.length < 3) {
      setFormModal((prev) => ({ ...prev, error: 'Code must be at least 3 characters.' }));
      return;
    }
    const val = Number(f.discountValue);
    if (!Number.isFinite(val) || val <= 0) {
      setFormModal((prev) => ({ ...prev, error: 'Discount value must be greater than 0.' }));
      return;
    }
    if (f.discountType === 'percentage' && val > 100) {
      setFormModal((prev) => ({ ...prev, error: 'Percentage discount cannot exceed 100%.' }));
      return;
    }
    if (f.applicableProducts.length === 0) {
      setFormModal((prev) => ({ ...prev, error: 'Select at least one applicable plan.' }));
      return;
    }

    const payload: DiscountMutationPayload = {
      code,
      description: f.description.trim(),
      discountType: f.discountType,
      discountValue: val,
      minPurchaseAmount: f.minPurchaseAmount ? Number(f.minPurchaseAmount) : 0,
      maxDiscountAmount: f.maxDiscountAmount ? Number(f.maxDiscountAmount) : null,
      maxTotalRedemptions: f.maxTotalRedemptions ? Number(f.maxTotalRedemptions) : null,
      maxRedemptionsPerUser: f.maxRedemptionsPerUser ? Number(f.maxRedemptionsPerUser) : null,
      startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : null,
      expiresAt: f.expiresAt ? new Date(f.expiresAt).toISOString() : null,
      isActive: f.isActive,
      firstTimeOnly: f.firstTimeOnly,
      applicableProducts: f.applicableProducts,
    };

    setSavingForm(true);
    try {
      if (f.id) {
        await discountApi.adminUpdate(f.id, payload);
        notify(`Updated discount code ${code}.`, 'success');
      } else {
        await discountApi.adminCreate(payload);
        notify(`Created discount code ${code}.`, 'success');
      }
      setFormModal({ open: false, form: EMPTY_FORM, error: '' });
      await loadData();
    } catch (err: any) {
      setFormModal((prev) => ({
        ...prev,
        error: err?.response?.data?.message || 'Failed to save discount code.',
      }));
    } finally {
      setSavingForm(false);
    }
  };

  const handleBulkGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const count = Number(bulkModal.count);
    const val = Number(bulkModal.discountValue);
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      setBulkModal((prev) => ({ ...prev, error: 'Count must be an integer between 1 and 100.' }));
      return;
    }
    if (!Number.isFinite(val) || val <= 0) {
      setBulkModal((prev) => ({ ...prev, error: 'Discount value must be greater than 0.' }));
      return;
    }
    setSavingBulk(true);
    try {
      const res = await discountApi.adminBulkGenerate({
        prefix: bulkModal.prefix.trim().toUpperCase(),
        count,
        length: Number(bulkModal.length) || 6,
        discountType: bulkModal.discountType,
        discountValue: val,
        minPurchaseAmount: bulkModal.minPurchaseAmount ? Number(bulkModal.minPurchaseAmount) : 0,
        maxDiscountAmount: bulkModal.maxDiscountAmount ? Number(bulkModal.maxDiscountAmount) : null,
        maxTotalRedemptions: bulkModal.maxTotalRedemptions ? Number(bulkModal.maxTotalRedemptions) : null,
        maxRedemptionsPerUser: bulkModal.maxRedemptionsPerUser
          ? Number(bulkModal.maxRedemptionsPerUser)
          : null,
        expiresAt: bulkModal.expiresAt ? new Date(bulkModal.expiresAt).toISOString() : null,
        firstTimeOnly: bulkModal.firstTimeOnly,
        applicableProducts: bulkModal.applicableProducts,
      });
      notify(`Generated ${res.generated} discount codes.`, 'success');
      setBulkModal((prev) => ({ ...prev, open: false, error: '' }));
      await loadData();
    } catch (err: any) {
      setBulkModal((prev) => ({
        ...prev,
        error: err?.response?.data?.message || 'Bulk code generation failed.',
      }));
    } finally {
      setSavingBulk(false);
    }
  };

  const handleToggleActive = async (d: DiscountRecord) => {
    setBusyId(d.id);
    try {
      await discountApi.adminUpdate(d.id, { isActive: !d.isActive });
      notify(`${d.code} is now ${!d.isActive ? 'active' : 'inactive'}.`, 'success');
      await loadData();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to update discount status.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteOrArchive = async (d: DiscountRecord) => {
    setBusyId(d.id);
    try {
      const res = await discountApi.adminDeleteOrArchive(d.id);
      notify(res.message, 'success');
      await loadData();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to delete/archive discount.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportCsv = async () => {
    try {
      const csv = await discountApi.adminExportCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `resonance-discounts-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('Exported discount usage report (CSV).', 'success');
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to export CSV.', 'error');
    }
  };

  const toggleProduct = (
    list: string[],
    product: string,
    setter: (next: string[]) => void,
  ) => {
    if (list.includes(product)) {
      setter(list.filter((p) => p !== product));
    } else {
      setter([...list, product]);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>
            {isVi ? 'THANH TOÁN / KHUYẾN MÃI' : 'Monetization / Promotions'}
          </span>
          <h2 className={styles.pageTitle}>
            {isVi ? 'Quản lý mã giảm giá' : 'Discount Management'}
          </h2>
          <p className={styles.pageSub}>
            {isVi
              ? 'Tạo mã khuyến mãi, giới hạn lượt sử dụng và theo dõi mức giảm giá thanh toán Premium.'
              : 'Create promotional codes, enforce redemption limits, and monitor Premium checkout savings.'}
          </p>
        </div>
        <div className={styles.toolbar}>
          <button type="button" className={styles.btn} onClick={handleExportCsv}>
            {isVi ? 'Xuất CSV' : 'Export CSV'}
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => setBulkModal((prev) => ({ ...prev, open: true, error: '' }))}
          >
            {isVi ? 'Tạo hàng loạt' : 'Bulk Generate'}
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={openCreateModal}
          >
            {isVi ? '+ Tạo mã giảm giá' : '+ Create Discount'}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={loadData} />}

      {loading && !analytics ? (
        <AdminLoadingSkeleton rows={6} />
      ) : (
        <>
          <section className={chartStyles.kpiGrid} style={{ marginBottom: 20 }}>
            <KpiCard
              label={isVi ? 'Tổng số mã' : 'Total Codes'}
              value={analytics?.totalCodes ?? 0}
              sub={
                isVi
                  ? `${analytics?.activeCodes ?? 0} đang hoạt động · ${analytics?.expiredCodes ?? 0} hết hạn`
                  : `${analytics?.activeCodes ?? 0} active · ${analytics?.expiredCodes ?? 0} expired`
              }
            />
            <KpiCard
              label={isVi ? 'Lượt dùng đã xác nhận' : 'Confirmed Redemptions'}
              value={analytics?.confirmedRedemptions ?? 0}
              sub={
                isVi
                  ? `${analytics?.activeReservations ?? 0} đang chờ thanh toán`
                  : `${analytics?.activeReservations ?? 0} pending checkout reservations`
              }
            />
            <KpiCard
              label={isVi ? 'Tổng tiền đã giảm' : 'Total Discount Granted'}
              value={formatVnd(analytics?.totalDiscountGranted ?? 0)}
              sub={isVi ? 'Chỉ tính đơn đã thanh toán thành công' : 'Verified paid orders only'}
            />
            <KpiCard
              label={isVi ? 'Doanh thu sau giảm giá' : 'Revenue After Discounts'}
              value={formatVnd(analytics?.totalRevenueAfterDiscount ?? 0)}
              sub={
                isVi
                  ? `${analytics?.releasedOrExpired ?? 0} lượt giữ chỗ đã hủy/hết hạn`
                  : `${analytics?.releasedOrExpired ?? 0} released/expired holds`
              }
            />
          </section>

          {analytics && analytics.dailyTrend && analytics.dailyTrend.length > 0 && (
            <section className={styles.card} style={{ marginBottom: 20 }}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>
                  {isVi ? 'Lượt dùng mã giảm giá (30 ngày qua)' : 'Confirmed Redemptions (Last 30 Days)'}
                </h3>
              </div>
              <LineAreaChart
                data={analytics.dailyTrend.map((d) => ({
                  label: formatBucketLabel(d.date, i18n.language),
                  value: Number(d.redemptions || 0),
                }))}
                color="#5FD7A5"
                ariaLabel={isVi ? 'Lượt dùng mã giảm giá theo thời gian' : 'Confirmed discount redemptions over time'}
              />
            </section>
          )}

          <section className={styles.card}>
            <div className={styles.cardHeader} style={{ flexWrap: 'wrap', gap: 12 }}>
              <h3 className={styles.cardTitle}>
                {isVi ? `Danh sách mã giảm giá (${total})` : `Discount Codes (${total})`}
              </h3>
              <div className={styles.toolbar}>
                <input
                  type="search"
                  className={styles.input}
                  placeholder={isVi ? 'Tìm mã hoặc mô tả...' : 'Search code or description...'}
                  aria-label={isVi ? 'Tìm mã giảm giá' : 'Search discount codes'}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ minWidth: 210 }}
                />
                <select
                  className={styles.input}
                  aria-label={isVi ? 'Lọc theo trạng thái' : 'Filter by status'}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">{isVi ? 'Tất cả hiện hành' : 'All Active/Current'}</option>
                  <option value="active">{isVi ? 'Đang hoạt động' : 'Active'}</option>
                  <option value="inactive">{isVi ? 'Tạm ngưng' : 'Inactive'}</option>
                  <option value="scheduled">{isVi ? 'Đã lên lịch' : 'Scheduled'}</option>
                  <option value="expired">{isVi ? 'Hết hạn' : 'Expired'}</option>
                  <option value="archived">{isVi ? 'Đã lưu trữ' : 'Archived'}</option>
                </select>
                <select
                  className={styles.input}
                  aria-label={isVi ? 'Lọc theo loại giảm giá' : 'Filter by discount type'}
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <option value="all">{isVi ? 'Tất cả loại' : 'All Types'}</option>
                  <option value="percentage">{isVi ? 'Phần trăm (%)' : 'Percentage (%)'}</option>
                  <option value="fixed">{isVi ? 'Số tiền cố định (VND)' : 'Fixed Amount (VND)'}</option>
                </select>
              </div>
            </div>

            {loading ? (
              <AdminLoadingSkeleton rows={5} />
            ) : discounts.length === 0 ? (
              <AdminEmptyState
                title={isVi ? 'Không tìm thấy mã giảm giá' : 'No discount codes found'}
                description={
                  isVi
                    ? 'Hãy tạo mã khuyến mãi mới hoặc điều chỉnh bộ lọc.'
                    : 'Create a promotional code or adjust your search filters.'
                }
              />
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{isVi ? 'Mã' : 'Code'}</th>
                        <th>{isVi ? 'Giá trị' : 'Value'}</th>
                        <th>{isVi ? 'Lượt dùng' : 'Usage'}</th>
                        <th>{isVi ? 'Đã giảm' : 'Granted'}</th>
                        <th>{isVi ? 'Hiệu lực' : 'Validity'}</th>
                        <th>{isVi ? 'Trạng thái' : 'Status'}</th>
                        <th style={{ textAlign: 'right' }}>{isVi ? 'Thao tác' : 'Actions'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {discounts.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <strong style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.06em' }}>
                                {d.code}
                              </strong>
                              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                {d.description || '—'}
                              </span>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                                {d.firstTimeOnly && (
                                  <span className={badgeClassForTone(styles, 'purple')}>
                                    {isVi ? 'Lần đầu' : 'First-time'}
                                  </span>
                                )}
                                {d.minPurchaseAmount > 0 && (
                                  <span className={badgeClassForTone(styles, 'neutral')}>
                                    {isVi ? 'Tối thiểu' : 'Min'} {formatVnd(d.minPurchaseAmount)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td>
                            <strong>
                              {d.discountType === 'percentage'
                                ? `${d.discountValue}%`
                                : formatVnd(d.discountValue)}
                            </strong>
                            {d.discountType === 'percentage' && d.maxDiscountAmount !== null && (
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                {isVi ? 'Tối đa' : 'Cap'} {formatVnd(d.maxDiscountAmount)}
                              </div>
                            )}
                          </td>
                          <td>
                            <div>
                              <strong>{d.usageCount}</strong>
                              <span style={{ color: 'var(--text-muted)' }}>
                                {' '}
                                / {d.maxTotalRedemptions ?? '∞'}
                              </span>
                            </div>
                            {d.reservedCount > 0 && (
                              <div style={{ fontSize: 11, color: 'var(--status-info)' }}>
                                +{d.reservedCount} {isVi ? 'đang giữ chỗ' : 'reserved'}
                              </div>
                            )}
                          </td>
                          <td>{formatVnd(d.totalDiscountGranted)}</td>
                          <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            <div>
                              {d.startsAt
                                ? new Date(d.startsAt).toLocaleDateString(locale)
                                : isVi
                                  ? 'Ngay lập tức'
                                  : 'Immediate'}
                            </div>
                            <div style={{ color: 'var(--text-muted)' }}>
                              →{' '}
                              {d.expiresAt
                                ? new Date(d.expiresAt).toLocaleDateString(locale)
                                : isVi
                                  ? 'Không hết hạn'
                                  : 'No expiry'}
                            </div>
                          </td>
                          <td>
                            <span className={badgeClassForTone(styles, statusBadgeTone(d.status))}>
                              {statusLabel(d.status)}
                            </span>
                          </td>
                          <td>
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'flex-end',
                                gap: 6,
                                flexWrap: 'wrap',
                              }}
                            >
                              <button
                                type="button"
                                className={styles.btn}
                                onClick={() => loadRedemptionHistory(d, 1, '')}
                              >
                                {isVi ? 'Lịch sử' : 'History'}
                              </button>
                              {!d.isArchived && (
                                <>
                                  <button
                                    type="button"
                                    className={styles.btn}
                                    onClick={() => openEditModal(d)}
                                  >
                                    {isVi ? 'Sửa' : 'Edit'}
                                  </button>
                                  <button
                                    type="button"
                                    className={styles.btn}
                                    disabled={busyId === d.id}
                                    onClick={() => handleToggleActive(d)}
                                  >
                                    {d.isActive
                                      ? isVi
                                        ? 'Tạm ngưng'
                                        : 'Deactivate'
                                      : isVi
                                        ? 'Kích hoạt'
                                        : 'Activate'}
                                  </button>
                                  <button
                                    type="button"
                                    className={`${styles.btn} ${styles.btnDanger}`}
                                    disabled={busyId === d.id}
                                    onClick={() => handleDeleteOrArchive(d)}
                                  >
                                    {d.usageCount > 0
                                      ? isVi
                                        ? 'Lưu trữ'
                                        : 'Archive'
                                      : isVi
                                        ? 'Xóa'
                                        : 'Delete'}
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <AdminPagination
                  page={page}
                  pageSize={PAGE_SIZE}
                  total={total}
                  onPageChange={setPage}
                />
              </>
            )}
          </section>
        </>
      )}

      {/* Create / Edit Discount Modal */}
      <AdminDialog
        open={formModal.open}
        title={
          formModal.form.id
            ? isVi
              ? `Chỉnh sửa ${formModal.form.code}`
              : `Edit ${formModal.form.code}`
            : isVi
              ? 'Tạo mã giảm giá'
              : 'Create Discount Code'
        }
        description={
          isVi
            ? 'Cấu hình quy tắc giảm giá, giới hạn lượt dùng và thời gian hiệu lực.'
            : 'Configure discount rules, eligibility limits, and validity window.'
        }
        onClose={() => setFormModal((prev) => ({ ...prev, open: false }))}
      >
        <form onSubmit={handleSaveForm} style={{ display: 'grid', gap: 12 }}>
          {formModal.error && (
            <div style={{ color: 'var(--status-error)', fontSize: 13 }}>{formModal.error}</div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Mã giảm giá *' : 'Code *'}</span>
              <input
                type="text"
                className={styles.input}
                required
                placeholder="WELCOME20"
                value={formModal.form.code}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, code: e.target.value.toUpperCase() },
                  }))
                }
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Loại giảm giá *' : 'Discount Type *'}</span>
              <select
                className={styles.input}
                value={formModal.form.discountType}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, discountType: e.target.value as DiscountType },
                  }))
                }
              >
                <option value="percentage">{isVi ? 'Phần trăm (%)' : 'Percentage (%)'}</option>
                <option value="fixed">{isVi ? 'Số tiền cố định (VND)' : 'Fixed Amount (VND)'}</option>
              </select>
            </label>
          </div>

          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            <span>{isVi ? 'Mô tả' : 'Description'}</span>
            <input
              type="text"
              className={styles.input}
              placeholder={isVi ? 'Giảm 20% cho gói Premium đầu tiên' : '20% off first Premium subscription'}
              value={formModal.form.description}
              onChange={(e) =>
                setFormModal((prev) => ({
                  ...prev,
                  form: { ...prev.form, description: e.target.value },
                }))
              }
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Giá trị' : 'Value'} ({formModal.form.discountType === 'percentage' ? '%' : 'VND'}) *</span>
              <input
                type="number"
                className={styles.input}
                min="1"
                max={formModal.form.discountType === 'percentage' ? '100' : undefined}
                required
                value={formModal.form.discountValue}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, discountValue: e.target.value },
                  }))
                }
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Đơn tối thiểu (VND)' : 'Min Purchase (VND)'}</span>
              <input
                type="number"
                className={styles.input}
                min="0"
                value={formModal.form.minPurchaseAmount}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, minPurchaseAmount: e.target.value },
                  }))
                }
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Giảm tối đa (VND)' : 'Max Discount Cap (VND)'}</span>
              <input
                type="number"
                className={styles.input}
                min="0"
                placeholder={isVi ? 'Tùy chọn' : 'Optional'}
                disabled={formModal.form.discountType !== 'percentage'}
                value={formModal.form.maxDiscountAmount}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, maxDiscountAmount: e.target.value },
                  }))
                }
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Tổng lượt dùng tối đa' : 'Max Total Redemptions'}</span>
              <input
                type="number"
                className={styles.input}
                min="1"
                placeholder={isVi ? 'Không giới hạn' : 'Unlimited'}
                value={formModal.form.maxTotalRedemptions}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, maxTotalRedemptions: e.target.value },
                  }))
                }
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Tối đa mỗi người dùng' : 'Max Per User'}</span>
              <input
                type="number"
                className={styles.input}
                min="1"
                placeholder="1"
                value={formModal.form.maxRedemptionsPerUser}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, maxRedemptionsPerUser: e.target.value },
                  }))
                }
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Bắt đầu lúc (UTC)' : 'Starts At (UTC)'}</span>
              <input
                type="datetime-local"
                className={styles.input}
                value={formModal.form.startsAt}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, startsAt: e.target.value },
                  }))
                }
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Hết hạn lúc (UTC)' : 'Expires At (UTC)'}</span>
              <input
                type="datetime-local"
                className={styles.input}
                value={formModal.form.expiresAt}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, expiresAt: e.target.value },
                  }))
                }
              />
            </label>
          </div>

          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={formModal.form.applicableProducts.includes('premium_monthly')}
                onChange={() =>
                  toggleProduct(formModal.form.applicableProducts, 'premium_monthly', (next) =>
                    setFormModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, applicableProducts: next },
                    })),
                  )
                }
              />
              {isVi ? 'Premium Tháng' : 'Premium Monthly'}
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={formModal.form.applicableProducts.includes('premium_yearly')}
                onChange={() =>
                  toggleProduct(formModal.form.applicableProducts, 'premium_yearly', (next) =>
                    setFormModal((prev) => ({
                      ...prev,
                      form: { ...prev.form, applicableProducts: next },
                    })),
                  )
                }
              />
              {isVi ? 'Premium Năm' : 'Premium Yearly'}
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={formModal.form.firstTimeOnly}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, firstTimeOnly: e.target.checked },
                  }))
                }
              />
              {isVi ? 'Chỉ người đăng ký lần đầu' : 'First-time subscribers only'}
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={formModal.form.isActive}
                onChange={(e) =>
                  setFormModal((prev) => ({
                    ...prev,
                    form: { ...prev.form, isActive: e.target.checked },
                  }))
                }
              />
              {isVi ? 'Đang hoạt động' : 'Active'}
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className={styles.btn}
              onClick={() => setFormModal((prev) => ({ ...prev, open: false }))}
            >
              {isVi ? 'Hủy' : 'Cancel'}
            </button>
            <button
              type="submit"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={savingForm}
            >
              {savingForm
                ? isVi
                  ? 'Đang lưu...'
                  : 'Saving...'
                : formModal.form.id
                  ? isVi
                    ? 'Lưu thay đổi'
                    : 'Save Changes'
                  : isVi
                    ? 'Tạo mã'
                    : 'Create Code'}
            </button>
          </div>
        </form>
      </AdminDialog>

      {/* Bulk Generate Codes Modal */}
      <AdminDialog
        open={bulkModal.open}
        title={isVi ? 'Tạo mã giảm giá hàng loạt' : 'Bulk Generate Discount Codes'}
        description={
          isVi
            ? 'Tạo tối đa 100 mã khuyến mãi ngẫu nhiên dùng chung một cấu hình.'
            : 'Generate up to 100 unique random promotional codes sharing the same configuration.'
        }
        onClose={() => setBulkModal((prev) => ({ ...prev, open: false }))}
      >
        <form onSubmit={handleBulkGenerate} style={{ display: 'grid', gap: 12 }}>
          {bulkModal.error && (
            <div style={{ color: 'var(--status-error)', fontSize: 13 }}>{bulkModal.error}</div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Tiền tố' : 'Prefix'}</span>
              <input
                type="text"
                className={styles.input}
                value={bulkModal.prefix}
                onChange={(e) =>
                  setBulkModal((prev) => ({ ...prev, prefix: e.target.value.toUpperCase() }))
                }
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Số lượng (1–100)' : 'Count (1–100)'}</span>
              <input
                type="number"
                className={styles.input}
                min="1"
                max="100"
                required
                value={bulkModal.count}
                onChange={(e) => setBulkModal((prev) => ({ ...prev, count: e.target.value }))}
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Độ dài hậu tố' : 'Suffix Length'}</span>
              <input
                type="number"
                className={styles.input}
                min="4"
                max="16"
                value={bulkModal.length}
                onChange={(e) => setBulkModal((prev) => ({ ...prev, length: e.target.value }))}
              />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Loại' : 'Type'}</span>
              <select
                className={styles.input}
                value={bulkModal.discountType}
                onChange={(e) =>
                  setBulkModal((prev) => ({ ...prev, discountType: e.target.value as DiscountType }))
                }
              >
                <option value="percentage">{isVi ? 'Phần trăm (%)' : 'Percentage (%)'}</option>
                <option value="fixed">{isVi ? 'Số tiền cố định (VND)' : 'Fixed Amount (VND)'}</option>
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Giá trị' : 'Value'}</span>
              <input
                type="number"
                className={styles.input}
                min="1"
                required
                value={bulkModal.discountValue}
                onChange={(e) =>
                  setBulkModal((prev) => ({ ...prev, discountValue: e.target.value }))
                }
              />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Số lượt mỗi mã' : 'Uses per Code'}</span>
              <input
                type="number"
                className={styles.input}
                min="1"
                value={bulkModal.maxTotalRedemptions}
                onChange={(e) =>
                  setBulkModal((prev) => ({ ...prev, maxTotalRedemptions: e.target.value }))
                }
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>{isVi ? 'Hết hạn lúc (UTC)' : 'Expires At (UTC)'}</span>
              <input
                type="datetime-local"
                className={styles.input}
                value={bulkModal.expiresAt}
                onChange={(e) => setBulkModal((prev) => ({ ...prev, expiresAt: e.target.value }))}
              />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className={styles.btn}
              onClick={() => setBulkModal((prev) => ({ ...prev, open: false }))}
            >
              {isVi ? 'Hủy' : 'Cancel'}
            </button>
            <button
              type="submit"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={savingBulk}
            >
              {savingBulk
                ? isVi
                  ? 'Đang tạo...'
                  : 'Generating...'
                : isVi
                  ? 'Tạo mã'
                  : 'Generate Codes'}
            </button>
          </div>
        </form>
      </AdminDialog>

      {/* Redemption History Modal */}
      <AdminDialog
        open={historyModal.open}
        title={
          isVi
            ? `Lịch sử sử dụng — ${historyModal.discount?.code || ''}`
            : `Redemption History — ${historyModal.discount?.code || ''}`
        }
        description={
          isVi
            ? 'Mọi lượt giữ chỗ khi thanh toán, xác nhận sử dụng và lượt hủy/hết hạn.'
            : 'Every checkout reservation, confirmed redemption, and released/expired hold.'
        }
        onClose={() => setHistoryModal((prev) => ({ ...prev, open: false }))}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {isVi ? `${historyModal.total} bản ghi` : `${historyModal.total} record(s)`}
            </span>
            <select
              className={styles.input}
              aria-label={isVi ? 'Lọc lịch sử theo trạng thái' : 'Filter redemptions by status'}
              value={historyModal.status}
              onChange={(e) => {
                if (historyModal.discount) {
                  loadRedemptionHistory(historyModal.discount, 1, e.target.value);
                }
              }}
            >
              <option value="">{isVi ? 'Tất cả trạng thái' : 'All Statuses'}</option>
              <option value="confirmed">{isVi ? 'Đã xác nhận' : 'Confirmed'}</option>
              <option value="reserved">{isVi ? 'Đang giữ chỗ' : 'Reserved'}</option>
              <option value="released">{isVi ? 'Đã hủy giữ' : 'Released'}</option>
              <option value="expired">{isVi ? 'Hết hạn' : 'Expired'}</option>
            </select>
          </div>

          {historyModal.loading ? (
            <AdminLoadingSkeleton rows={4} />
          ) : historyModal.items.length === 0 ? (
            <AdminEmptyState
              title={isVi ? 'Chưa có lượt sử dụng nào' : 'No redemptions yet'}
              description={
                isVi
                  ? 'Lịch sử sẽ hiển thị tại đây khi người dùng áp dụng mã này lúc thanh toán.'
                  : 'Redemptions will appear here once users apply this code at checkout.'
              }
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{isVi ? 'Người dùng' : 'User'}</th>
                    <th>{isVi ? 'Thanh toán' : 'Payment'}</th>
                    <th>{isVi ? 'Tiết kiệm' : 'Savings'}</th>
                    <th>{isVi ? 'Trạng thái' : 'Status'}</th>
                    <th>{isVi ? 'Thời gian' : 'Date'}</th>
                  </tr>
                </thead>
                <tbody>
                  {historyModal.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div>{r.username || r.userId.slice(0, 8)}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {r.email || ''}
                        </div>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div>{r.paymentReference || '—'}</div>
                        <div style={{ color: 'var(--text-muted)' }}>{r.paymentProvider || ''}</div>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div>-{formatVnd(r.discountAmount)}</div>
                        <div style={{ color: 'var(--text-muted)' }}>
                          {isVi ? 'Thành tiền:' : 'Final:'} {formatVnd(r.finalAmount)}
                        </div>
                      </td>
                      <td>
                        <span className={badgeClassForTone(styles, statusBadgeTone(r.status))}>
                          {isVi
                            ? ({
                                confirmed: 'Đã xác nhận',
                                reserved: 'Đang giữ chỗ',
                                released: 'Đã hủy giữ',
                                expired: 'Hết hạn',
                              }[r.status] || r.status)
                            : r.status}
                        </span>
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {new Date(r.confirmedAt || r.createdAt).toLocaleString(isVi ? 'vi-VN' : 'en-US')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {historyModal.discount && historyModal.total > 10 && (
            <AdminPagination
              page={historyModal.page}
              pageSize={10}
              total={historyModal.total}
              onPageChange={(nextPage) => {
                if (historyModal.discount) {
                  loadRedemptionHistory(historyModal.discount, nextPage, historyModal.status);
                }
              }}
            />
          )}
        </div>
      </AdminDialog>
    </div>
  );
};

export default AdminDiscountsPage;
