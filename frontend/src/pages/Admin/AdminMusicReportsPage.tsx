import React, { useCallback, useEffect, useState } from 'react';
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

function formatCategory(cat: string): string {
  return (
    REPORT_CATEGORY_OPTIONS.find((c) => c.value === cat)?.label ||
    cat.replace(/_/g, ' ')
  );
}

function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const AdminMusicReportsPage: React.FC = () => {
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
      setError(err?.response?.data?.message || 'Failed to load music reports');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, categoryFilter, dateFrom, dateTo, sortDir]);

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
      setError(err?.response?.data?.message || 'Failed to load report details');
    } finally {
      setDetailLoading(false);
    }
  }, []);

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
      setFeedback('Internal note added.');
      await loadDetail(selectedId);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to add note');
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
      setFeedback(`Status updated to ${status}.`);
      await Promise.all([loadDetail(selectedId), loadDashboard()]);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to update status');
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
      setFeedback(`Action "${actionType.replace(/_/g, ' ')}" applied and audited.`);
      await Promise.all([loadDetail(selectedId), loadDashboard()]);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Moderation action failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.overline}>TRUST &amp; SAFETY</p>
          <h1 className={styles.title}>Music Reports &amp; Moderation</h1>
        </div>
        <Button variant="outline" onClick={loadDashboard} disabled={loading}>
          Refresh
        </Button>
      </header>

      {/* Status Summary Cards */}
      <section className={styles.kpiGrid} aria-label="Report overview">
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>TOTAL REPORTS</span>
          <strong className={styles.kpiValue}>{analytics?.total ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiWarning}`}>
          <span className={styles.kpiLabel}>PENDING</span>
          <strong className={styles.kpiValue}>{analytics?.pending ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiInfo}`}>
          <span className={styles.kpiLabel}>UNDER REVIEW</span>
          <strong className={styles.kpiValue}>{analytics?.underReview ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiSuccess}`}>
          <span className={styles.kpiLabel}>RESOLVED</span>
          <strong className={styles.kpiValue}>{analytics?.resolved ?? 0}</strong>
        </div>
        <div className={`${styles.kpiCard} ${styles.kpiMuted}`}>
          <span className={styles.kpiLabel}>REJECTED / DISMISSED</span>
          <strong className={styles.kpiValue}>
            {(analytics?.rejected ?? 0) + (analytics?.dismissed ?? 0)}
          </strong>
        </div>
      </section>

      {/* Media CDN Health Strip */}
      {cdnMetrics && (
        <section className={styles.cdnStrip} aria-label="Media CDN delivery metrics">
          <div>
            <span className={styles.kpiLabel}>MEDIA CDN</span>
            <p className={styles.cdnDomain}>
              {cdnMetrics.cdnBaseUrl || 'Local /storage origin'} ·{' '}
              <span>
                {cdnMetrics.cloudflarePurgeEnabled
                  ? 'Cloudflare Purge Active'
                  : 'Cloudflare Purge Unconfigured'}
              </span>
            </p>
          </div>
          <div className={styles.cdnStats}>
            <span>Tracks: <strong>{cdnMetrics.storage.totalTracks}</strong></span>
            <span>Audio Storage: <strong>{formatBytes(cdnMetrics.storage.totalAudioBytes)}</strong></span>
            <span>Purged URLs: <strong>{cdnMetrics.counters.cachePurgeUrlsCount}</strong></span>
            <span>Upload Failures: <strong>{cdnMetrics.counters.uploadFailureCount}</strong></span>
            <span>Delivery Errors: <strong>{cdnMetrics.counters.audioDeliveryErrors + cdnMetrics.counters.imageDeliveryErrors}</strong></span>
          </div>
        </section>
      )}

      {/* Filters */}
      <section className={styles.filterBar} aria-label="Filter reports">
        <input
          type="search"
          className={styles.filterInput}
          placeholder="Search by track title, artist, or reporter…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search reports"
        />

        <select
          className={styles.filterSelect}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((st) => (
            <option key={st} value={st}>
              {st.replace(/_/g, ' ')}
            </option>
          ))}
        </select>

        <select
          className={styles.filterSelect}
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter by category"
        >
          <option value="">All categories</option>
          {REPORT_CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <input
          type="date"
          className={styles.filterDate}
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="From date"
        />
        <input
          type="date"
          className={styles.filterDate}
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="To date"
        />

        <button
          type="button"
          className={styles.sortBtn}
          onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
        >
          Date: {sortDir === 'desc' ? 'Newest' : 'Oldest'}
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
            <p className={styles.placeholder}>Loading music reports…</p>
          ) : reports.length === 0 ? (
            <div className={styles.placeholder}>
              <Icon name="Check" size={28} />
              <p>No reports match the current filters.</p>
            </div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Track / Artist</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Track State</th>
                  <th>Submitted</th>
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
                        {rep.track?.title || 'Deleted track'}
                      </strong>
                      <div className={styles.subText}>
                        {rep.track?.artistName || 'Unknown Artist'}
                      </div>
                    </td>
                    <td>{formatCategory(rep.category)}</td>
                    <td>
                      <span className={`${styles.badge} ${styles[`status_${rep.status}`] || ''}`}>
                        {rep.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td>
                      <span className={styles.trackState}>
                        {rep.track?.moderationStatus || 'ACTIVE'}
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
        <aside className={styles.detailPane} aria-label="Report details">
          {!selectedId ? (
            <div className={styles.placeholder}>
              <Icon name="AlertTriangle" size={28} />
              <p>Select a report to inspect details and take moderation actions.</p>
            </div>
          ) : detailLoading || !detail ? (
            <p className={styles.placeholder}>Loading report details…</p>
          ) : (
            <div className={styles.detailContent}>
              <div className={styles.detailHeader}>
                <div>
                  <span className={`${styles.badge} ${styles[`status_${detail.status}`] || ''}`}>
                    {detail.status.replace(/_/g, ' ')}
                  </span>
                  <h2 className={styles.detailTitle}>{detail.track?.title || 'Track'}</h2>
                  <p className={styles.subText}>
                    Artist: {detail.track?.artistName} · Track status:{' '}
                    <strong>{detail.track?.moderationStatus || 'ACTIVE'}</strong> ·{' '}
                    {detail.relatedReportCount} total report(s) on this track
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.closeBtn}
                  onClick={() => setSelectedId(null)}
                  aria-label="Close detail panel"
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
                  <strong>Category:</strong> {formatCategory(detail.category)}
                </p>
                <p>
                  <strong>Reporter:</strong>{' '}
                  {detail.reporter ? `@${detail.reporter.username}` : 'Unknown'}
                </p>
                <p>
                  <strong>Submitted:</strong> {formatDate(detail.createdAt)}
                </p>
                {detail.description && (
                  <p>
                    <strong>Description:</strong> {detail.description}
                  </p>
                )}
                {detail.rightsClaimInfo &&
                  Object.keys(detail.rightsClaimInfo).length > 0 && (
                    <div className={styles.rightsSummary}>
                      <strong>Rights Claim Details</strong>
                      {detail.rightsClaimInfo.relationship && (
                        <div>Relationship: {detail.rightsClaimInfo.relationship}</div>
                      )}
                      {detail.rightsClaimInfo.originalWorkRef && (
                        <div>Original work: {detail.rightsClaimInfo.originalWorkRef}</div>
                      )}
                      {detail.rightsClaimInfo.statement && (
                        <div>Statement: {detail.rightsClaimInfo.statement}</div>
                      )}
                    </div>
                  )}
              </div>

              {/* Moderation Controls */}
              <div className={styles.actionsBox}>
                <h3>Moderation Actions</h3>
                <input
                  type="text"
                  className={styles.detailInput}
                  placeholder="Reason / internal note for this action…"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                />
                <input
                  type="text"
                  className={styles.detailInput}
                  placeholder="Optional message to artist (never includes reporter identity)…"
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
                    Under Review
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => handleModerationAction('REQUEST_INFO')}
                  >
                    Request Info
                  </Button>
                  {detail.track?.status === 'published' ? (
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={submitting}
                      onClick={() => handleModerationAction('DISABLE_TRACK')}
                    >
                      Disable Track
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={submitting}
                      onClick={() => handleModerationAction('RESTORE_TRACK')}
                    >
                      Restore Track
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={submitting}
                    onClick={() => handleModerationAction('RESOLVE')}
                  >
                    Resolve
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => handleModerationAction('REJECT')}
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => handleModerationAction('DISMISS_DUPLICATE')}
                  >
                    Dismiss Duplicate
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={submitting}
                    onClick={() => handleModerationAction('REMOVE_TRACK')}
                  >
                    Remove Track
                  </Button>
                </div>
              </div>

              {/* Internal Note Form */}
              <form className={styles.noteForm} onSubmit={handleAddNote}>
                <input
                  type="text"
                  className={styles.detailInput}
                  placeholder="Add internal moderation note…"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                />
                <Button type="submit" size="sm" variant="outline" disabled={submitting || !noteInput.trim()}>
                  Add Note
                </Button>
              </form>

              {/* Audit History */}
              <div className={styles.historyBox}>
                <h3>Moderation History</h3>
                {(!detail.actions || detail.actions.length === 0) ? (
                  <p className={styles.subText}>No moderation actions recorded yet.</p>
                ) : (
                  <ul className={styles.historyList}>
                    {detail.actions.map((act: any) => (
                      <li key={act.id} className={styles.historyItem}>
                        <div className={styles.historyTop}>
                          <strong>{act.actionType.replace(/_/g, ' ')}</strong>
                          <span className={styles.monoCell}>{formatDate(act.createdAt)}</span>
                        </div>
                        {act.previousStatus && act.newStatus && act.previousStatus !== act.newStatus && (
                          <div className={styles.subText}>
                            {act.previousStatus} → {act.newStatus}
                          </div>
                        )}
                        {act.internalNote && (
                          <div className={styles.noteText}>Note: {act.internalNote}</div>
                        )}
                        {act.admin?.username && (
                          <div className={styles.subText}>by @{act.admin.username}</div>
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
