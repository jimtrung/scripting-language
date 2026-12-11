import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi, type AdminArtistApplication } from '../../api/admin.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import styles from './AdminLayout.module.css';

const AdminArtistApplicationsPage = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [applications, setApplications] = useState<AdminArtistApplication[]>([]);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Review dialog state
  const [reviewTarget, setReviewTarget] = useState<{
    app: AdminArtistApplication;
    action: 'approve' | 'reject';
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await adminApi.getArtistApplications(statusFilter);
      setApplications(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load artist applications.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return applications;
    return applications.filter(
      (app) =>
        (app.stageName || '').toLowerCase().includes(q) ||
        (app.applicantUsername || '').toLowerCase().includes(q) ||
        (app.applicantEmail || '').toLowerCase().includes(q) ||
        (app.genre || '').toLowerCase().includes(q),
    );
  }, [applications, search]);

  const openReviewModal = (app: AdminArtistApplication, action: 'approve' | 'reject') => {
    setReviewTarget({ app, action });
    setReviewNotes('');
  };

  const confirmReview = async () => {
    if (!reviewTarget) return;
    const { app, action } = reviewTarget;
    setBusyId(app.id);
    try {
      const res = await adminApi.reviewArtistApplication(app.id, action, reviewNotes.trim());
      notify(
        res?.message ||
          (action === 'approve'
            ? `Approved "${app.stageName}" as an artist.`
            : `Rejected application for "${app.stageName}".`),
        'success',
      );
      setReviewTarget(null);
      setReviewNotes('');
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to review artist application.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.applications.overline')}</span>
          <h2 className={styles.pageTitle}>{t('admin.applications.title')}</h2>
          <p className={styles.pageSub}>{t('admin.applications.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label="Filter application status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="pending">{t('admin.moderation.pending')}</option>
            <option value="approved">{t('admin.moderation.approved')}</option>
            <option value="rejected">{t('admin.moderation.rejected')}</option>
            <option value="all">{t('admin.moderation.allStatuses')}</option>
          </select>
          <input
            type="search"
            className={styles.input}
            aria-label="Search artist applications"
            placeholder={t('admin.applications.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {t('admin.common.refresh')}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={5} />
      ) : filtered.length === 0 ? (
        <AdminEmptyState
          icon="Mic"
          title={t('admin.applications.emptyTitle')}
          description={
            statusFilter === 'pending'
              ? t('admin.applications.emptyPending')
              : t('admin.applications.emptyFiltered')
          }
        />
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('admin.applications.colApplicant')}</th>
                <th>{t('admin.applications.colGenreBio')}</th>
                <th>{t('admin.applications.colPortfolio')}</th>
                <th>{t('admin.applications.colSubmitted')}</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((app) => {
                const avatar = app.avatarUrl ? getCoverUrl(app.avatarUrl) : '';
                return (
                  <tr key={app.id}>
                    <td>
                      <div className={styles.rowMedia}>
                        <span className={styles.avatar}>
                          {avatar ? (
                            <img
                              src={avatar}
                              alt={app.stageName}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            (app.stageName || '?').charAt(0).toUpperCase()
                          )}
                        </span>
                        <div>
                          <strong>{app.stageName}</strong>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            @{app.applicantUsername} · {app.applicantEmail}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ maxWidth: 300 }}>
                      <div>
                        <span className={styles.badge}>{app.genre || 'Unspecified'}</span>
                      </div>
                      {app.bio && (
                        <div
                          style={{
                            marginTop: 6,
                            fontSize: 12,
                            color: 'var(--text-secondary)',
                            lineHeight: 1.4,
                          }}
                        >
                          {app.bio.length > 140 ? `${app.bio.slice(0, 140)}…` : app.bio}
                        </div>
                      )}
                    </td>
                    <td>
                      {app.portfolioUrl ? (
                        <a
                          href={app.portfolioUrl}
                          target="_blank"
                          rel="noreferrer"
                          className={styles.btn}
                        >
                          View Link
                        </a>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      )}
                    </td>
                    <td className={styles.monoCell}>
                      {new Date(app.createdAt).toLocaleDateString()}
                    </td>
                    <td>
                      <span
                        className={`${styles.badge} ${
                          app.status === 'approved'
                            ? styles.badgeAccent
                            : app.status === 'rejected'
                              ? styles.badgeDanger
                              : styles.badgeWarn
                        }`}
                      >
                        {app.status}
                      </span>
                      {app.reviewerUsername && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                          by @{app.reviewerUsername}
                        </div>
                      )}
                    </td>
                    <td>
                      {app.status === 'pending' ? (
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnPrimary}`}
                            disabled={busyId === app.id}
                            onClick={() => openReviewModal(app, 'approve')}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            disabled={busyId === app.id}
                            onClick={() => openReviewModal(app, 'reject')}
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {app.reviewNotes || 'Reviewed'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {reviewTarget && (
        <div
          className={styles.dialogBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-dialog-title"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 460,
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-strong)',
              borderRadius: 14,
              padding: 24,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <h3 id="review-dialog-title" style={{ margin: 0, color: 'var(--text-primary)' }}>
              {reviewTarget.action === 'approve'
                ? `Approve "${reviewTarget.app.stageName}"?`
                : `Reject "${reviewTarget.app.stageName}"?`}
            </h3>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              {reviewTarget.action === 'approve'
                ? `This will upgrade @${reviewTarget.app.applicantUsername}'s role to Artist, create their verified artist profile, and unlock Artist Studio.`
                : `The applicant @${reviewTarget.app.applicantUsername} will be notified and may revise and re-apply later.`}
            </p>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                Review Notes (Optional)
              </span>
              <textarea
                rows={3}
                className={styles.input}
                placeholder={
                  reviewTarget.action === 'approve'
                    ? 'Welcome to Resonance!'
                    : 'Share a brief reason so the applicant can improve their request...'
                }
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
              <button
                type="button"
                className={styles.btn}
                disabled={busyId === reviewTarget.app.id}
                onClick={() => setReviewTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`${styles.btn} ${
                  reviewTarget.action === 'approve' ? styles.btnPrimary : styles.btnDanger
                }`}
                disabled={busyId === reviewTarget.app.id}
                onClick={confirmReview}
              >
                {busyId === reviewTarget.app.id
                  ? 'Processing...'
                  : reviewTarget.action === 'approve'
                    ? 'Confirm Approve'
                    : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminArtistApplicationsPage;
