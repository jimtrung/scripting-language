import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  REPORT_CATEGORY_OPTIONS,
  reportingApi,
  type MediaDeliveryMetrics,
  type ReportStatus,
} from '../../api/reporting.api';
import { Icon } from '../../components/Icons/Icons';
import Button from '../../components/Shared/Button';
import styles from './AdminMusicReportsPage.module.css';

const STATUS_OPTIONS: ReportStatus[] = [
  'PENDING',
  'UNDER_REVIEW',
  'RESOLVED',
  'REJECTED',
  'DISMISSED',
];

const CATEGORY_LABELS_VI: Record<string, string> = {
  COPYRIGHT_INFRINGEMENT: 'Vi phạm bản quyền',
  UNAUTHORIZED_UPLOAD: 'Tải lên trái phép',
  INCORRECT_ARTIST_ATTRIBUTION: 'Sai tên nghệ sĩ',
  INCORRECT_METADATA: 'Sai thông tin bài hát',
  DUPLICATE_TRACK: 'Bài hát trùng lặp',
  BROKEN_AUDIO: 'Âm thanh lỗi / hỏng',
  INAPPROPRIATE_CONTENT: 'Nội dung không phù hợp',
  SPAM_MISLEADING: 'Spam hoặc gây hiểu nhầm',
  OTHER: 'Khác',
};

const STATUS_LABELS_VI: Record<string, string> = {
  PENDING: 'Chờ xử lý',
  UNDER_REVIEW: 'Đang xem xét',
  RESOLVED: 'Đã giải quyết',
  REJECTED: 'Đã từ chối',
  DISMISSED: 'Đã bỏ qua',
};

const ACTION_LABELS_VI: Record<string, string> = {
  STATUS_CHANGE: 'Đổi trạng thái',
  INTERNAL_NOTE: 'Ghi chú nội bộ',
  REQUEST_INFO: 'Yêu cầu bổ sung thông tin',
  DISABLE_TRACK: 'Tạm vô hiệu hóa bài hát',
  RESTORE_TRACK: 'Khôi phục bài hát',
  REMOVE_TRACK: 'Gỡ bài hát',
  DISMISS_DUPLICATE: 'Bỏ qua báo cáo trùng lặp',
  RESOLVE: 'Đánh dấu đã giải quyết',
  REJECT: 'Từ chối báo cáo',
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

const AdminMusicReportsPage: React.FC = () => {
  const { i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const locale = isVi ? 'vi-VN' : 'en-US';

  const [analytics, setAnalytics] = useState<any>(null);
  const [cdnMetrics, setCdnMetrics] = useState<MediaDeliveryMetrics | null>(null);
  const [reports, setReports] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  // Detail panel
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [artistMessage, setArtistMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const formatCategory = (cat: string) =>
    isVi
      ? CATEGORY_LABELS_VI[cat] || cat.replace(/_/g, ' ')
      : REPORT_CATEGORY_OPTIONS.find((c) => c.value === cat)?.label || cat.replace(/_/g, ' ');

  const formatStatus = (st: string) =>
    isVi ? STATUS_LABELS_VI[st] || st : st.replace(/_/g, ' ');

  const formatAction = (act: string) =>
    isVi ? ACTION_LABELS_VI[act] || act.replace(/_/g, ' ') : act.replace(/_/g, ' ');

  const formatTrackState = (st?: string) => {
    const k = String(st || 'ACTIVE').toUpperCase();
    if (!isVi) return k;
    if (k === 'ACTIVE') return 'Hoạt động';
    if (k === 'DISABLED') return 'Đã vô hiệu hóa';
    if (k === 'REMOVED') return 'Đã gỡ';
    return k;
  };

  const formatDate = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(locale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [analyticsRes, listRes, mediaRes] = await Promise.all([
        reportingApi.getAdminAnalytics(),
        reportingApi.listAdminReports({
          search: search.trim() || undefined,
          status: statusFilter || undefined,
          category: categoryFilter || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          sort: sortDir,
          limit: 50,
        }),
        reportingApi.getMediaDeliveryMetrics().catch(() => null),
      ]);
      setAnalytics(analyticsRes);
      setReports(listRes?.reports || []);
      if (mediaRes) setCdnMetrics(mediaRes);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          (isVi ? 'Không thể tải danh sách báo cáo âm nhạc' : 'Failed to load music reports'),
      );
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, categoryFilter, dateFrom, dateTo, sortDir, isVi]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setFeedback(null);
    try {
      const res = await reportingApi.getAdminReportDetail(id);
      setDetail(res);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          (isVi ? 'Không thể tải chi tiết báo cáo' : 'Failed to load report details'),
      );
    } finally {
      setDetailLoading(false);
    }
  }, [isVi]);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !noteInput.trim()) return;
    setSubmitting(true);
    try {
      await reportingApi.addInternalNote(selectedId, noteInput.trim());
      setNoteInput('');
      setFeedback(isVi ? 'Đã thêm ghi chú nội bộ.' : 'Internal note added.');
      await loadDetail(selectedId);
    } catch (err: any) {
      setError(err?.response?.data?.message || (isVi ? 'Không thể thêm ghi chú' : 'Failed to add note'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (status: ReportStatus) => {
    if (!selectedId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await reportingApi.updateReportStatus(selectedId, {
        status,
        internalNote: actionReason.trim() || undefined,
        artistMessage: artistMessage.trim() || undefined,
      });
      setActionReason('');
      setArtistMessage('');
      setFeedback(
        isVi
          ? `Đã cập nhật trạng thái thành "${formatStatus(status)}".`
          : `Status updated to ${status}.`,
      );
      await Promise.all([loadDetail(selectedId), loadDashboard()]);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          (isVi ? 'Không thể cập nhật trạng thái' : 'Failed to update status'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleModerationAction = async (
    actionType:
      | 'REQUEST_INFO'
      | 'DISABLE_TRACK'
      | 'RESTORE_TRACK'
      | 'REMOVE_TRACK'
      | 'DISMISS_DUPLICATE'
      | 'RESOLVE'
      | 'REJECT',
  ) => {
    if (!selectedId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await reportingApi.executeModerationAction(selectedId, {
        actionType,
        reason: actionReason.trim() || undefined,
        internalNote: actionReason.trim() || undefined,
        artistMessage: artistMessage.trim() || undefined,
      });
      setActionReason('');
      setArtistMessage('');
      setFeedback(
        isVi
          ? `Đã áp dụng thao tác "${formatAction(actionType)}" và ghi nhật ký kiểm tra.`
          : `Action "${actionType.replace(/_/g, ' ')}" applied and audited.`,
      );
      await Promise.all([loadDetail(selectedId), loadDashboard()]);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          (isVi ? 'Thao tác kiểm duyệt thất bại' : 'Moderation action failed'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.overline}>
            {isVi ? 'TIN CẬY & AN TOÀN NỘI DUNG' : 'TRUST & SAFETY'}
          </p>
          <h1 className={styles.title}>
            {isVi ? 'Báo cáo âm nhạc & Kiểm duyệt' : 'Music Reports & Moderation'}
          </h1>
        </div>
        <Button variant="outline" onClick={loadDashboard} disabled={loading}>
          {isVi ? 'Làm mới' : 'Refresh'}
        </Button>
      </header>

      {/* Status Summary Cards */}
      <section className={styles.kpiGrid} aria-label={isVi ? 'Tổng quan báo cáo' : 'Report overview'}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>{isVi ? 'TỔNG BÁO CÁO' : 'TOTAL REPORTS'}</span>
          <strong className={styles.kpiValue}>{analytics?.total ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiWarning}`}>
          <span className={styles.kpiLabel}>{isVi ? 'CHỜ XỬ LÝ' : 'PENDING'}</span>
          <strong className={styles.kpiValue}>{analytics?.pending ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiInfo}`}>
          <span className={styles.kpiLabel}>{isVi ? 'ĐANG XEM XÉT' : 'UNDER REVIEW'}</span>
          <strong className={styles.kpiValue}>{analytics?.underReview ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiSuccess}`}>
          <span className={styles.kpiLabel}>{isVi ? 'ĐÃ GIẢI QUYẾT' : 'RESOLVED'}</span>
          <strong className={styles.kpiValue}>{analytics?.resolved ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiMuted}`}>
          <span className={styles.kpiLabel}>{isVi ? 'TỪ CHỐI / BỎ QUA' : 'REJECTED / DISMISSED'}</span>
          <strong className={styles.kpiValue}>
            {(analytics?.rejected ?? 0) + (analytics?.dismissed ?? 0)}
          </strong>
        </div>
      </section>

      {/* Media CDN Health Strip */}
      {cdnMetrics && (
        <section className={styles.cdnStrip} aria-label={isVi ? 'Chỉ số phân phối Media CDN' : 'Media CDN delivery metrics'}>
          <div>
            <span className={styles.kpiLabel}>MEDIA CDN</span>
            <p className={styles.cdnDomain}>
              {cdnMetrics.cdnBaseUrl || (isVi ? 'Nguồn /storage nội bộ' : 'Local /storage origin')} ·{' '}
              <span>
                {cdnMetrics.cloudflarePurgeEnabled
                  ? isVi
                    ? 'Cloudflare Purge đang bật'
                    : 'Cloudflare Purge Active'
                  : isVi
                    ? 'Chưa cấu hình Cloudflare Purge'
                    : 'Cloudflare Purge Unconfigured'}
              </span>
            </p>
          </div>
          <div className={styles.cdnStats}>
            <span>{isVi ? 'Bài hát' : 'Tracks'}: <strong>{cdnMetrics.storage.totalTracks}</strong></span>
            <span>{isVi ? 'Dung lượng âm thanh' : 'Audio Storage'}: <strong>{formatBytes(cdnMetrics.storage.totalAudioBytes)}</strong></span>
            <span>{isVi ? 'URL đã xóa cache' : 'Purged URLs'}: <strong>{cdnMetrics.counters.cachePurgeUrlsCount}</strong></span>
            <span>{isVi ? 'Lỗi tải lên' : 'Upload Failures'}: <strong>{cdnMetrics.counters.uploadFailureCount}</strong></span>
            <span>{isVi ? 'Lỗi phân phối' : 'Delivery Errors'}: <strong>{cdnMetrics.counters.audioDeliveryErrors + cdnMetrics.counters.imageDeliveryErrors}</strong></span>
          </div>
        </section>
      )}

      {/* Filters */}
      <section className={styles.filterBar} aria-label={isVi ? 'Lọc báo cáo' : 'Filter reports'}>
        <input
          type="search"
          className={styles.filterInput}
          placeholder={
            isVi
              ? 'Tìm theo tên bài hát, nghệ sĩ hoặc người báo cáo…'
              : 'Search by track title, artist, or reporter…'
          }
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={isVi ? 'Tìm kiếm báo cáo' : 'Search reports'}
        />

        <select
          className={styles.filterSelect}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label={isVi ? 'Lọc theo trạng thái' : 'Filter by status'}
        >
          <option value="">{isVi ? 'Tất cả trạng thái' : 'All statuses'}</option>
          {STATUS_OPTIONS.map((st) => (
            <option key={st} value={st}>
              {formatStatus(st)}
            </option>
          ))}
        </select>

        <select
          className={styles.filterSelect}
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label={isVi ? 'Lọc theo danh mục' : 'Filter by category'}
        >
          <option value="">{isVi ? 'Tất cả danh mục' : 'All categories'}</option>
          {REPORT_CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {formatCategory(opt.value)}
            </option>
          ))}
        </select>

        <input
          type="date"
          className={styles.filterDate}
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label={isVi ? 'Từ ngày' : 'From date'}
        />
        <input
          type="date"
          className={styles.filterDate}
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label={isVi ? 'Đến ngày' : 'To date'}
        />

        <button
          type="button"
          className={styles.sortBtn}
          onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
        >
          {isVi ? 'Ngày gửi' : 'Date'}: {sortDir === 'desc' ? (isVi ? 'Mới nhất' : 'Newest') : (isVi ? 'Cũ nhất' : 'Oldest')}
        </button>
      </section>

      {error && (
        <div className={styles.errorAlert} role="alert">
          {error}
        </div>
      )}

      {/* Main Split: Reports Table + Detail Panel */}
      <div className={styles.splitGrid}>
        <div className={styles.tableWrap}>
          {loading ? (
            <p className={styles.placeholder}>
              {isVi ? 'Đang tải danh sách báo cáo…' : 'Loading music reports…'}
            </p>
          ) : reports.length === 0 ? (
            <div className={styles.placeholder}>
              <Icon name="Check" size={28} />
              <p>
                {isVi
                  ? 'Không có báo cáo nào phù hợp với bộ lọc hiện tại.'
                  : 'No reports match the current filters.'}
              </p>
            </div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{isVi ? 'Bài hát / Nghệ sĩ' : 'Track / Artist'}</th>
                  <th>{isVi ? 'Danh mục' : 'Category'}</th>
                  <th>{isVi ? 'Trạng thái' : 'Status'}</th>
                  <th>{isVi ? 'Tình trạng bài hát' : 'Track State'}</th>
                  <th>{isVi ? 'Ngày gửi' : 'Submitted'}</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((rep) => (
                  <tr
                    key={rep.id}
                    className={selectedId === rep.id ? styles.rowSelected : ''}
                    onClick={() => setSelectedId(rep.id)}
                  >
                    <td>
                      <strong className={styles.trackTitle}>
                        {rep.track?.title || (isVi ? 'Bài hát đã xóa' : 'Deleted track')}
                      </strong>
                      <div className={styles.subText}>
                        {rep.track?.artistName || (isVi ? 'Nghệ sĩ không rõ' : 'Unknown Artist')}
                      </div>
                    </td>
                    <td>{formatCategory(rep.category)}</td>
                    <td>
                      <span className={`${styles.badge} ${styles[`status_${rep.status}`] || ''}`}>
                        {formatStatus(rep.status)}
                      </span>
                    </td>
                    <td>
                      <span className={styles.trackState}>
                        {formatTrackState(rep.track?.moderationStatus)}
                      </span>
                    </td>
                    <td className={styles.monoCell}>{formatDate(rep.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Report Detail & Moderation Actions Panel */}
        <aside className={styles.detailPane} aria-label={isVi ? 'Chi tiết báo cáo' : 'Report details'}>
          {!selectedId ? (
            <div className={styles.placeholder}>
              <Icon name="AlertTriangle" size={28} />
              <p>
                {isVi
                  ? 'Chọn một báo cáo để xem chi tiết và thực hiện kiểm duyệt.'
                  : 'Select a report to inspect details and take moderation actions.'}
              </p>
            </div>
          ) : detailLoading || !detail ? (
            <p className={styles.placeholder}>
              {isVi ? 'Đang tải chi tiết báo cáo…' : 'Loading report details…'}
            </p>
          ) : (
            <div className={styles.detailContent}>
              <div className={styles.detailHeader}>
                <div>
                  <span className={`${styles.badge} ${styles[`status_${detail.status}`] || ''}`}>
                    {formatStatus(detail.status)}
                  </span>
                  <h2 className={styles.detailTitle}>
                    {detail.track?.title || (isVi ? 'Bài hát' : 'Track')}
                  </h2>
                  <p className={styles.subText}>
                    {isVi ? 'Nghệ sĩ' : 'Artist'}: {detail.track?.artistName} ·{' '}
                    {isVi ? 'Trạng thái bài hát' : 'Track status'}:{' '}
                    <strong>{formatTrackState(detail.track?.moderationStatus)}</strong> ·{' '}
                    {detail.relatedReportCount} {isVi ? 'báo cáo liên quan' : 'total report(s)'}
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.closeBtn}
                  onClick={() => setSelectedId(null)}
                  aria-label={isVi ? 'Đóng bảng chi tiết' : 'Close detail panel'}
                >
                  <Icon name="Close" size={16} />
                </button>
              </div>

              {feedback && (
                <div className={styles.successBanner} role="status">
                  {feedback}
                </div>
              )}

              <div className={styles.infoBlock}>
                <p>
                  <strong>{isVi ? 'Danh mục' : 'Category'}:</strong> {formatCategory(detail.category)}
                </p>
                <p>
                  <strong>{isVi ? 'Người báo cáo' : 'Reporter'}:</strong>{' '}
                  {detail.reporter ? `@${detail.reporter.username}` : isVi ? 'Không rõ' : 'Unknown'}
                </p>
                <p>
                  <strong>{isVi ? 'Thời gian gửi' : 'Submitted'}:</strong> {formatDate(detail.createdAt)}
                </p>
                {detail.description && (
                  <p>
                    <strong>{isVi ? 'Mô tả' : 'Description'}:</strong> {detail.description}
                  </p>
                )}
                {detail.rightsClaimInfo &&
                  Object.keys(detail.rightsClaimInfo).length > 0 && (
                    <div className={styles.rightsSummary}>
                      <strong>{isVi ? 'Thông tin khiếu nại bản quyền' : 'Rights Claim Details'}</strong>
                      {detail.rightsClaimInfo.relationship && (
                        <div>{isVi ? 'Quan hệ quyền' : 'Relationship'}: {detail.rightsClaimInfo.relationship}</div>
                      )}
                      {detail.rightsClaimInfo.originalWorkRef && (
                        <div>{isVi ? 'Tác phẩm gốc' : 'Original work'}: {detail.rightsClaimInfo.originalWorkRef}</div>
                      )}
                      {detail.rightsClaimInfo.statement && (
                        <div>{isVi ? 'Tuyên bố' : 'Statement'}: {detail.rightsClaimInfo.statement}</div>
                      )}
                    </div>
                  )}
              </div>

              {/* Moderation Controls */}
              <div className={styles.actionsBox}>
                <h3>{isVi ? 'Thao tác kiểm duyệt' : 'Moderation Actions'}</h3>
                <input
                  type="text"
                  className={styles.detailInput}
                  placeholder={isVi ? 'Lý do / ghi chú nội bộ cho thao tác này…' : 'Reason / internal note for this action…'}
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                />
                <input
                  type="text"
                  className={styles.detailInput}
                  placeholder={
                    isVi
                      ? 'Thông báo gửi nghệ sĩ (không bao gồm danh tính người báo cáo)…'
                      : 'Optional message to artist (never includes reporter identity)…'
                  }
                  value={artistMessage}
                  onChange={(e) => setArtistMessage(e.target.value)}
                />

                <div className={styles.actionButtons}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => handleStatusChange('UNDER_REVIEW')}
                  >
                    {isVi ? 'Đang xem xét' : 'Under Review'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => handleModerationAction('REQUEST_INFO')}
                  >
                    {isVi ? 'Yêu cầu thông tin' : 'Request Info'}
                  </Button>
                  {detail.track?.status === 'published' ? (
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={submitting}
                      onClick={() => handleModerationAction('DISABLE_TRACK')}
                    >
                      {isVi ? 'Tạm ẩn bài hát' : 'Disable Track'}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={submitting}
                      onClick={() => handleModerationAction('RESTORE_TRACK')}
                    >
                      {isVi ? 'Khôi phục bài hát' : 'Restore Track'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={submitting}
                    onClick={() => handleModerationAction('RESOLVE')}
                  >
                    {isVi ? 'Giải quyết' : 'Resolve'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => handleModerationAction('REJECT')}
                  >
                    {isVi ? 'Từ chối' : 'Reject'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => handleModerationAction('DISMISS_DUPLICATE')}
                  >
                    {isVi ? 'Bỏ qua trùng lặp' : 'Dismiss Duplicate'}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={submitting}
                    onClick={() => handleModerationAction('REMOVE_TRACK')}
                  >
                    {isVi ? 'Gỡ bài hát' : 'Remove Track'}
                  </Button>
                </div>
              </div>

              {/* Internal Note Form */}
              <form className={styles.noteForm} onSubmit={handleAddNote}>
                <input
                  type="text"
                  className={styles.detailInput}
                  placeholder={isVi ? 'Thêm ghi chú kiểm duyệt nội bộ…' : 'Add internal moderation note…'}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                />
                <Button type="submit" size="sm" variant="outline" disabled={submitting || !noteInput.trim()}>
                  {isVi ? 'Thêm ghi chú' : 'Add Note'}
                </Button>
              </form>

              {/* Audit History */}
              <div className={styles.historyBox}>
                <h3>{isVi ? 'Lịch sử kiểm duyệt' : 'Moderation History'}</h3>
                {(!detail.actions || detail.actions.length === 0) ? (
                  <p className={styles.subText}>
                    {isVi ? 'Chưa có hành động kiểm duyệt nào được ghi nhận.' : 'No moderation actions recorded yet.'}
                  </p>
                ) : (
                  <ul className={styles.historyList}>
                    {detail.actions.map((act: any) => (
                      <li key={act.id} className={styles.historyItem}>
                        <div className={styles.historyTop}>
                          <strong>{formatAction(act.actionType)}</strong>
                          <span className={styles.monoCell}>{formatDate(act.createdAt)}</span>
                        </div>
                        {act.previousStatus && act.newStatus && act.previousStatus !== act.newStatus && (
                          <div className={styles.subText}>
                            {formatStatus(act.previousStatus)} → {formatStatus(act.newStatus)}
                          </div>
                        )}
                        {act.internalNote && (
                          <div className={styles.noteText}>
                            {isVi ? 'Ghi chú' : 'Note'}: {act.internalNote}
                          </div>
                        )}
                        {act.admin?.username && (
                          <div className={styles.subText}>
                            {isVi ? 'bởi' : 'by'} @{act.admin.username}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};

export default AdminMusicReportsPage;
