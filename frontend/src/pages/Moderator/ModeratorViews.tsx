import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import {
  moderationApi,
  type ModeratorOverviewResponse,
  type ModeratorPlaylistItem,
  type ModeratorReportItem,
  type ModeratorTrackItem,
  type ModeratorUserItem,
} from '@/api/moderation.api';
import type { ModeratorContextValue } from './ModeratorLayout';
import { DonutChart, HorizontalRankBars } from '../Admin/components/AdminCharts';
import { getAudioUrl, getCoverUrl } from '@/utils/urlUtil';
import styles from './ModeratorLayout.module.css';

export type ModeratorSection =
  | 'overview'
  | 'tasks'
  | 'pending'
  | 'tracks'
  | 'track-detail'
  | 'reports'
  | 'report-detail'
  | 'playlists'
  | 'copyright'
  | 'artist-verification'
  | 'users'
  | 'suspended'
  | 'history'
  | 'analytics';

function statusBadge(status?: string): string {
  const s = String(status || '').toUpperCase();
  if (['RESOLVED', 'ACTIVE', 'PUBLISHED', 'APPROVED'].includes(s)) {
    return `${styles.badge} ${styles.badgeSuccess}`;
  }
  if (['UNDER_REVIEW', 'NORMAL'].includes(s)) {
    return `${styles.badge} ${styles.badgeInfo}`;
  }
  if (['PENDING', 'HIDDEN', 'REPORTED', 'HIGH'].includes(s)) {
    return `${styles.badge} ${styles.badgeWarn}`;
  }
  if (['REJECTED', 'DISMISSED', 'REMOVED', 'URGENT', 'SUSPENDED'].includes(s)) {
    return `${styles.badge} ${styles.badgeDanger}`;
  }
  return styles.badge;
}

const ModeratorViews: React.FC<{ section: ModeratorSection }> = ({ section }) => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { hasPermission } = useOutletContext<ModeratorContextValue>();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Overview
  const [overview, setOverview] = useState<ModeratorOverviewResponse | null>(null);

  // Reports
  const [reports, setReports] = useState<ModeratorReportItem[]>([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [reportDetail, setReportDetail] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Tracks
  const [tracks, setTracks] = useState<ModeratorTrackItem[]>([]);
  const [trackDetail, setTrackDetail] = useState<any>(null);

  // Playlists
  const [playlists, setPlaylists] = useState<ModeratorPlaylistItem[]>([]);

  // Artist applications
  const [applications, setApplications] = useState<any[]>([]);

  // Users
  const [users, setUsers] = useState<ModeratorUserItem[]>([]);
  const [violationsView, setViolationsView] = useState<{ user: any; violations: any[] } | null>(null);

  // History & Analytics
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);

  // Shared Action Dialog state (mandatory reasons & confirmations)
  const [reasonInput, setReasonInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === 'overview') {
        setOverview(await moderationApi.getOverview());
      } else if (['reports', 'tasks', 'pending', 'copyright'].includes(section)) {
        const res = await moderationApi.listReports({
          search: search.trim() || undefined,
          status: section === 'pending' ? 'PENDING' : statusFilter !== 'all' ? statusFilter : undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          assignedToMe: section === 'tasks' ? true : undefined,
          copyrightOnly: section === 'copyright' ? true : undefined,
          page,
          pageSize: 15,
        });
        setReports(res.items || []);
        setReportsTotal(res.total || 0);
      } else if (section === 'report-detail' && id) {
        setReportDetail(await moderationApi.getReportDetail(id));
      } else if (section === 'tracks') {
        const res = await moderationApi.listTracks({
          search: search.trim() || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          page,
          pageSize: 15,
        });
        setTracks(res.items || []);
      } else if (section === 'track-detail' && id) {
        setTrackDetail(await moderationApi.getTrackDetail(id));
      } else if (section === 'playlists') {
        const res = await moderationApi.listPlaylists({
          search: search.trim() || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          page,
          pageSize: 15,
        });
        setPlaylists(res.items || []);
      } else if (section === 'artist-verification') {
        setApplications(await moderationApi.listArtistApplications(statusFilter));
      } else if (section === 'users' || section === 'suspended') {
        const res = await moderationApi.listUsers({
          search: search.trim() || undefined,
          suspendedOnly: section === 'suspended' ? true : undefined,
          page,
          pageSize: 15,
        });
        setUsers(res.items || []);
      } else if (section === 'history') {
        const res = await moderationApi.getPersonalHistory({ page, pageSize: 20 });
        setHistoryItems(res.items || []);
      } else if (section === 'analytics') {
        setAnalytics(await moderationApi.getAnalytics());
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Unable to load moderation data.');
    } finally {
      setLoading(false);
    }
  }, [section, id, search, statusFilter, categoryFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
    setNotice(null);
  }, [section, search, statusFilter, categoryFilter]);

  const runAction = async (fn: () => Promise<any>, successMsg: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(successMsg);
      setReasonInput('');
      setNoteInput('');
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {error && (
        <div
          className={styles.card}
          style={{
            borderColor: 'var(--status-error-border, rgba(255,122,110,0.4))',
            color: 'var(--status-error, #FF7A6E)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
          role="alert"
        >
          <span>{error}</span>
          <button type="button" className={styles.btn} onClick={load}>
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div
          className={styles.card}
          style={{
            borderColor: 'var(--status-success-border, rgba(95,215,165,0.4))',
            color: 'var(--status-success, #5FD7A5)',
          }}
          role="status"
        >
          {notice}
        </div>
      )}

      {loading ? (
        <div className={styles.card}>Loading moderation workspace...</div>
      ) : section === 'overview' && overview ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Overview</span>
              <h1 className={styles.pageTitle}>Moderation Overview</h1>
              <p className={styles.pageSub}>
                Live content safety queues, assigned tasks, and personal resolution activity.
              </p>
            </div>
            <button type="button" className={styles.btn} onClick={load}>
              Refresh
            </button>
          </header>

          <section className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Pending Reports</span>
              <strong className={styles.kpiValue} style={{ color: 'var(--status-warning, #E7C26B)' }}>
                {overview.kpis.pendingReports}
              </strong>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Pending Track Reviews</span>
              <strong className={styles.kpiValue}>{overview.kpis.pendingTrackReviews}</strong>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Assigned to Me</span>
              <strong className={styles.kpiValue} style={{ color: 'var(--status-info, #7DB4FF)' }}>
                {overview.kpis.assignedTasks}
              </strong>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Resolved Reports</span>
              <strong className={styles.kpiValue} style={{ color: 'var(--status-success, #5FD7A5)' }}>
                {overview.kpis.resolvedReports}
              </strong>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Avg Resolution Time</span>
              <strong className={styles.kpiValue}>
                {overview.kpis.avgResolutionHours !== null
                  ? `${overview.kpis.avgResolutionHours}h`
                  : 'N/A'}
              </strong>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Artist Applications</span>
              <strong className={styles.kpiValue}>{overview.kpis.pendingArtistApplications}</strong>
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>My Recent Moderation Actions</h2>
              <Link to="/moderator/history" className={styles.btn}>
                Full History
              </Link>
            </div>
            {overview.recentActions.length === 0 ? (
              <p className={styles.pageSub}>No moderation actions recorded yet.</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Target</th>
                      <th>Reason</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recentActions.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <span className={`${styles.badge} ${styles.badgeInfo}`}>{a.action}</span>
                        </td>
                        <td>
                          {a.targetType} {a.targetId ? `(${String(a.targetId).slice(0, 8)})` : ''}
                        </td>
                        <td style={{ color: 'var(--text-secondary)' }}>
                          {a.detailsJson?.reason || '—'}
                        </td>
                        <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {new Date(a.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : ['reports', 'tasks', 'pending', 'copyright'].includes(section) ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Moderation Queue</span>
              <h1 className={styles.pageTitle}>
                {section === 'tasks'
                  ? 'My Assigned Tasks'
                  : section === 'pending'
                  ? 'Pending Reviews'
                  : section === 'copyright'
                  ? 'Copyright & Unauthorized Upload Claims'
                  : 'Reported Tracks'}
              </h1>
            </div>
            <div className={styles.toolbar}>
              <input
                type="search"
                className={styles.input}
                placeholder="Search track, artist, category..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {section !== 'pending' && (
                <select
                  className={styles.input}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="UNDER_REVIEW">Under Review</option>
                  <option value="RESOLVED">Resolved</option>
                  <option value="DISMISSED">Dismissed</option>
                </select>
              )}
              {section !== 'copyright' && (
                <select
                  className={styles.input}
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="all">All Categories</option>
                  <option value="COPYRIGHT_INFRINGEMENT">Copyright Infringement</option>
                  <option value="UNAUTHORIZED_UPLOAD">Unauthorized Upload</option>
                  <option value="INCORRECT_ARTIST_ATTRIBUTION">Incorrect Attribution</option>
                  <option value="INAPPROPRIATE_CONTENT">Inappropriate Content</option>
                  <option value="SPAM_MISLEADING">Spam / Misleading</option>
                  <option value="DUPLICATE_TRACK">Duplicate Track</option>
                  <option value="INCORRECT_METADATA">Incorrect Metadata</option>
                  <option value="BROKEN_AUDIO">Broken Audio</option>
                  <option value="OTHER">Other</option>
                </select>
              )}
            </div>
          </header>

          <section className={styles.card}>
            {reports.length === 0 ? (
              <p className={styles.pageSub}>No reports matching your current filters.</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Track</th>
                      <th>Category</th>
                      <th>Priority</th>
                      <th>Status</th>
                      <th>Assigned</th>
                      <th>Submitted</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <img
                              src={getCoverUrl(r.trackCoverUrl || undefined)}
                              alt={r.trackTitle}
                              className={styles.thumb}
                            />
                            <div>
                              <strong>{r.trackTitle}</strong>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                {r.artistName}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>{r.category.replace(/_/g, ' ')}</td>
                        <td>
                          <span className={statusBadge(r.priority)}>
                            {r.escalatedToAdmin ? 'ESCALATED' : r.priority}
                          </span>
                        </td>
                        <td>
                          <span className={statusBadge(r.status)}>{r.status}</span>
                        </td>
                        <td>{r.assignedModeratorUsername || 'Unassigned'}</td>
                        <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {new Date(r.createdAt).toLocaleDateString()}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnPrimary}`}
                            onClick={() => navigate(`/moderator/reports/${r.id}`)}
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: 12.5 }}>
              <span>Showing {reports.length} of {reportsTotal}</span>
              <div className={styles.toolbar}>
                <button type="button" className={styles.btn} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Prev
                </button>
                <button type="button" className={styles.btn} disabled={page * 15 >= reportsTotal} onClick={() => setPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </div>
          </section>
        </>
      ) : section === 'report-detail' && reportDetail ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Report Review</span>
              <h1 className={styles.pageTitle}>
                {reportDetail.track?.title || 'Reported Track'}
              </h1>
              <p className={styles.pageSub}>
                Category: <strong>{reportDetail.category}</strong> · Status:{' '}
                <span className={statusBadge(reportDetail.status)}>{reportDetail.status}</span>
              </p>
            </div>
            <Link to="/moderator/reports" className={styles.btn}>
              ← Back to Queue
            </Link>
          </header>

          <div className={styles.twoCol}>
            <section className={styles.card}>
              <h2 className={styles.cardTitle} style={{ marginBottom: 12 }}>
                Evidence & Reported Track
              </h2>
              {reportDetail.track && (
                <div style={{ display: 'grid', gap: 12, marginBottom: 14 }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <img
                      src={getCoverUrl(reportDetail.track.coverUrl || undefined)}
                      alt={reportDetail.track.title}
                      className={styles.thumb}
                      style={{ width: 64, height: 64 }}
                    />
                    <div>
                      <strong>{reportDetail.track.title}</strong>
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        Artist: {reportDetail.track.artist?.name || 'Unknown'} · Status:{' '}
                        {reportDetail.track.status}
                      </div>
                      <Link
                        to={`/moderator/tracks/${reportDetail.track.id}`}
                        style={{ fontSize: 12.5, color: 'var(--status-info, #7DB4FF)' }}
                      >
                        Open full track review →
                      </Link>
                    </div>
                  </div>
                  {reportDetail.track.audioUrl && (
                    <audio controls src={getAudioUrl(reportDetail.track.audioUrl)} style={{ width: '100%' }} />
                  )}
                </div>
              )}

              <p style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                <strong>Description:</strong> {reportDetail.description || 'No description provided.'}
              </p>
              {reportDetail.rightsClaimInfo && Object.keys(reportDetail.rightsClaimInfo).length > 0 && (
                <pre
                  style={{
                    fontSize: 12,
                    background: 'var(--bg-tertiary)',
                    padding: 10,
                    borderRadius: 8,
                    overflowX: 'auto',
                  }}
                >
                  {JSON.stringify(reportDetail.rightsClaimInfo, null, 2)}
                </pre>
              )}
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Reporter (internal only — never disclosed to artist):{' '}
                <strong>{reportDetail.reporter?.username || 'Anonymous'}</strong>
              </p>
            </section>

            <section className={styles.card}>
              <h2 className={styles.cardTitle} style={{ marginBottom: 12 }}>
                Moderation Actions
              </h2>
              <label style={{ display: 'grid', gap: 6, marginBottom: 12, fontSize: 13 }}>
                <span>Reason / Resolution Summary (required for Resolve, Dismiss, Escalate)</span>
                <textarea
                  className={styles.textarea}
                  placeholder="Document your moderation finding or escalation reason..."
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                />
              </label>

              <div className={styles.toolbar} style={{ marginBottom: 16 }}>
                {hasPermission('reports.review') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(() => moderationApi.assignReportToSelf(reportDetail.id), 'Assigned report to you.')
                    }
                  >
                    Assign to Self
                  </button>
                )}
                {hasPermission('reports.resolve') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSuccess}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () => moderationApi.updateReportStatus(reportDetail.id, 'RESOLVED', reasonInput),
                        'Report resolved.',
                      )
                    }
                  >
                    Resolve
                  </button>
                )}
                {hasPermission('reports.dismiss') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnWarn}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () => moderationApi.updateReportStatus(reportDetail.id, 'DISMISSED', reasonInput),
                        'Report dismissed.',
                      )
                    }
                  >
                    Dismiss
                  </button>
                )}
                {hasPermission('reports.escalate') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnDanger}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () => moderationApi.escalateReport(reportDetail.id, reasonInput),
                        'Escalated to Admin.',
                      )
                    }
                  >
                    Escalate to Admin
                  </button>
                )}
              </div>

              {hasPermission('reports.notes.create') && (
                <div style={{ display: 'grid', gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>Add Internal Note</strong>
                  <input
                    type="text"
                    className={styles.input}
                    placeholder="Internal-only note..."
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.btn}
                    disabled={busy || !noteInput.trim()}
                    onClick={() =>
                      runAction(() => moderationApi.addReportNote(reportDetail.id, noteInput), 'Internal note added.')
                    }
                  >
                    Save Note
                  </button>
                </div>
              )}
            </section>
          </div>
        </>
      ) : section === 'tracks' ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Content Moderation</span>
              <h1 className={styles.pageTitle}>Track Reviews</h1>
            </div>
            <div className={styles.toolbar}>
              <input
                type="search"
                className={styles.input}
                placeholder="Search track title..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className={styles.input}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="published">Published</option>
                <option value="hidden">Hidden / Disabled</option>
              </select>
            </div>
          </header>

          <section className={styles.card}>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Track</th>
                    <th>Artist</th>
                    <th>Status</th>
                    <th>Open Reports</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {tracks.map((tr) => (
                    <tr key={tr.id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <img
                            src={getCoverUrl(tr.coverUrl || undefined)}
                            alt={tr.title}
                            className={styles.thumb}
                          />
                          <strong>{tr.title}</strong>
                        </div>
                      </td>
                      <td>{tr.artistName}</td>
                      <td>
                        <span className={statusBadge(tr.status)}>{tr.status}</span>
                      </td>
                      <td>{tr.openReportsCount}</td>
                      <td>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          onClick={() => navigate(`/moderator/tracks/${tr.id}`)}
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : section === 'track-detail' && trackDetail ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Track Review Detail</span>
              <h1 className={styles.pageTitle}>{trackDetail.track.title}</h1>
              <p className={styles.pageSub}>
                Artist: <strong>{trackDetail.track.artist?.name}</strong> · Status:{' '}
                <span className={statusBadge(trackDetail.track.status)}>{trackDetail.track.status}</span>
              </p>
            </div>
            <Link to="/moderator/tracks" className={styles.btn}>
              ← Back to Tracks
            </Link>
          </header>

          <div className={styles.twoCol}>
            <section className={styles.card}>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14 }}>
                <img
                  src={getCoverUrl(trackDetail.track.coverUrl || undefined)}
                  alt={trackDetail.track.title}
                  className={styles.thumb}
                  style={{ width: 84, height: 84 }}
                />
                <div>
                  <h2 style={{ margin: 0 }}>{trackDetail.track.title}</h2>
                  <p className={styles.pageSub}>
                    Genre: {trackDetail.track.genre || 'Unspecified'} · Duration: {trackDetail.track.duration}s
                  </p>
                </div>
              </div>
              <audio controls src={getAudioUrl(trackDetail.track.audioUrl)} style={{ width: '100%' }} />
            </section>

            <section className={styles.card}>
              <h2 className={styles.cardTitle} style={{ marginBottom: 10 }}>
                Review Decision (No Permanent Deletion)
              </h2>
              <textarea
                className={styles.textarea}
                placeholder="Reason (required for Reject, Request Changes, Disable, Escalate)..."
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                style={{ marginBottom: 12 }}
              />
              <div className={styles.toolbar}>
                {hasPermission('tracks.approve') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSuccess}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(() => moderationApi.reviewTrack(trackDetail.track.id, 'approve', reasonInput), 'Track approved.')
                    }
                  >
                    Approve
                  </button>
                )}
                {hasPermission('tracks.request_changes') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnWarn}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(() => moderationApi.reviewTrack(trackDetail.track.id, 'request_changes', reasonInput), 'Metadata changes requested.')
                    }
                  >
                    Request Changes
                  </button>
                )}
                {hasPermission('tracks.reject') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnDanger}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(() => moderationApi.reviewTrack(trackDetail.track.id, 'reject', reasonInput), 'Track rejected.')
                    }
                  >
                    Reject
                  </button>
                )}
                {hasPermission('tracks.disable') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnDanger}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(() => moderationApi.reviewTrack(trackDetail.track.id, 'disable', reasonInput), 'Track temporarily disabled.')
                    }
                  >
                    Disable
                  </button>
                )}
                {hasPermission('tracks.restore') && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    disabled={busy}
                    onClick={() =>
                      runAction(() => moderationApi.reviewTrack(trackDetail.track.id, 'restore', reasonInput), 'Track restored.')
                    }
                  >
                    Restore
                  </button>
                )}
              </div>
            </section>
          </div>
        </>
      ) : section === 'playlists' ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Playlist Moderation</span>
              <h1 className={styles.pageTitle}>Public & Reported Playlists</h1>
              <p className={styles.pageSub}>Private user playlists are strictly excluded.</p>
            </div>
            <input
              type="search"
              className={styles.input}
              placeholder="Search public playlist..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </header>
          <section className={styles.card}>
            <div style={{ marginBottom: 12 }}>
              <input
                type="text"
                className={styles.input}
                style={{ width: '100%', maxWidth: 460 }}
                placeholder="Reason for hiding playlist (required when hiding)..."
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
              />
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Playlist</th>
                    <th>Owner</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {playlists.map((pl) => (
                    <tr key={pl.id}>
                      <td><strong>{pl.name}</strong></td>
                      <td>{pl.ownerUsername}</td>
                      <td><span className={statusBadge(pl.status)}>{pl.status}</span></td>
                      <td className={styles.toolbar}>
                        {hasPermission('playlists.hide') && pl.status !== 'hidden' && (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            disabled={busy}
                            onClick={() =>
                              runAction(() => moderationApi.moderatePlaylist(pl.id, 'hide', reasonInput), 'Playlist hidden.')
                            }
                          >
                            Hide
                          </button>
                        )}
                        {hasPermission('playlists.restore') && pl.status === 'hidden' && (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSuccess}`}
                            disabled={busy}
                            onClick={() =>
                              runAction(() => moderationApi.moderatePlaylist(pl.id, 'restore', reasonInput), 'Playlist restored.')
                            }
                          >
                            Restore
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : section === 'artist-verification' ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Artist Moderation</span>
              <h1 className={styles.pageTitle}>Artist Verification Queue</h1>
            </div>
            <select
              className={styles.input}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </header>
          <section className={styles.card}>
            <input
              type="text"
              className={styles.input}
              style={{ width: '100%', maxWidth: 480, marginBottom: 12 }}
              placeholder="Review notes (optional for approve, recommended for reject)..."
              value={reasonInput}
              onChange={(e) => setReasonInput(e.target.value)}
            />
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Stage Name</th>
                    <th>Applicant</th>
                    <th>Genre</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map((app) => (
                    <tr key={app.id}>
                      <td><strong>{app.stageName}</strong></td>
                      <td>{app.applicantUsername}</td>
                      <td>{app.genre || '—'}</td>
                      <td><span className={statusBadge(app.status)}>{app.status}</span></td>
                      <td className={styles.toolbar}>
                        {app.status === 'pending' && hasPermission('artists.verification.approve') && (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSuccess}`}
                            disabled={busy}
                            onClick={() =>
                              runAction(() => moderationApi.reviewArtistApplication(app.id, 'approve', reasonInput), 'Artist application approved.')
                            }
                          >
                            Approve
                          </button>
                        )}
                        {app.status === 'pending' && hasPermission('artists.verification.reject') && (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            disabled={busy}
                            onClick={() =>
                              runAction(() => moderationApi.reviewArtistApplication(app.id, 'reject', reasonInput), 'Artist application rejected.')
                            }
                          >
                            Reject
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : section === 'users' || section === 'suspended' ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>User Safety</span>
              <h1 className={styles.pageTitle}>
                {section === 'suspended' ? 'Suspended Accounts' : 'User Safety & Violations'}
              </h1>
              <p className={styles.pageSub}>
                Public account overview only. Admin and Moderator accounts cannot be modified here.
              </p>
            </div>
            <input
              type="search"
              className={styles.input}
              placeholder="Search username..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </header>

          <section className={styles.card}>
            <input
              type="text"
              className={styles.input}
              style={{ width: '100%', maxWidth: 520, marginBottom: 12 }}
              placeholder="Mandatory reason for Warn / Suspend..."
              value={reasonInput}
              onChange={(e) => setReasonInput(e.target.value)}
            />
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Violations</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const isProtectedRole = ['admin', 'moderator'].includes(u.role);
                    return (
                      <tr key={u.id}>
                        <td>
                          <strong>{u.username}</strong>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {u.isVerified ? 'Verified' : 'Unverified'}
                          </div>
                        </td>
                        <td><span className={styles.badge}>{u.role}</span></td>
                        <td>
                          <span className={statusBadge(u.isSuspended ? 'SUSPENDED' : 'ACTIVE')}>
                            {u.isSuspended ? 'Suspended' : 'Active'}
                          </span>
                        </td>
                        <td>{u.violationsCount}</td>
                        <td className={styles.toolbar}>
                          {hasPermission('users.violations.read') && (
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={async () => {
                                const v = await moderationApi.getUserViolations(u.id);
                                setViolationsView(v);
                              }}
                            >
                              Violations
                            </button>
                          )}
                          {!isProtectedRole && hasPermission('users.warn') && (
                            <button
                              type="button"
                              className={`${styles.btn} ${styles.btnWarn}`}
                              disabled={busy}
                              onClick={() =>
                                runAction(() => moderationApi.warnUser(u.id, reasonInput), `Issued warning to ${u.username}.`)
                              }
                            >
                              Warn
                            </button>
                          )}
                          {!isProtectedRole && !u.isSuspended && hasPermission('users.suspend') && (
                            <button
                              type="button"
                              className={`${styles.btn} ${styles.btnDanger}`}
                              disabled={busy}
                              onClick={() =>
                                runAction(() => moderationApi.suspendUser(u.id, reasonInput), `Suspended ${u.username}.`)
                              }
                            >
                              Suspend
                            </button>
                          )}
                          {!isProtectedRole && u.isSuspended && hasPermission('users.restore') && (
                            <button
                              type="button"
                              className={`${styles.btn} ${styles.btnSuccess}`}
                              disabled={busy}
                              onClick={() =>
                                runAction(() => moderationApi.restoreUser(u.id, reasonInput), `Restored ${u.username}.`)
                              }
                            >
                              Restore
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {violationsView && (
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>
                  Violation History — {violationsView.user?.username}
                </h2>
                <button type="button" className={styles.btn} onClick={() => setViolationsView(null)}>
                  Close
                </button>
              </div>
              {violationsView.violations.length === 0 ? (
                <p className={styles.pageSub}>No recorded violations.</p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                  {violationsView.violations.map((v) => (
                    <li key={v.id} style={{ fontSize: 13 }}>
                      <strong>{v.actionType.toUpperCase()}</strong>: {v.reason} —{' '}
                      <span style={{ color: 'var(--text-muted)' }}>
                        by {v.actorUsername} ({new Date(v.createdAt).toLocaleString()})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      ) : section === 'history' ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Activity</span>
              <h1 className={styles.pageTitle}>My Moderation History</h1>
              <p className={styles.pageSub}>Read-only personal audit trail.</p>
            </div>
          </header>
          <section className={styles.card}>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Target</th>
                    <th>Reason</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {historyItems.map((h) => (
                    <tr key={h.id}>
                      <td><span className={`${styles.badge} ${styles.badgeInfo}`}>{h.action}</span></td>
                      <td>{h.targetType} ({String(h.targetId || '').slice(0, 8)})</td>
                      <td>{h.detailsJson?.reason || '—'}</td>
                      <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {new Date(h.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : section === 'analytics' && analytics ? (
        <>
          <header className={styles.pageHeader}>
            <div>
              <span className={styles.overline}>Activity</span>
              <h1 className={styles.pageTitle}>Moderation Analytics</h1>
              <p className={styles.pageSub}>Queue volume and safety category distribution (no financial data).</p>
            </div>
          </header>
          <div className={styles.twoCol}>
            <section className={styles.card}>
              <h2 className={styles.cardTitle} style={{ marginBottom: 12 }}>Reports by Status</h2>
              <DonutChart
                slices={(analytics.byStatus || []).map((s: any) => ({
                  label: s.status,
                  value: Number(s.count || 0),
                }))}
              />
            </section>
            <section className={styles.card}>
              <h2 className={styles.cardTitle} style={{ marginBottom: 12 }}>Reports by Category</h2>
              <HorizontalRankBars
                items={(analytics.byCategory || []).map((c: any) => ({
                  id: c.category,
                  title: String(c.category).replace(/_/g, ' '),
                  value: Number(c.count || 0),
                }))}
              />
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
};

export default ModeratorViews;
