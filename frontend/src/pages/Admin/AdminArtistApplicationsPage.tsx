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
      setError(err?.response?.data?.message || t('admin.applications.loadError'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, t]);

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
            ? t('admin.applications.approvedToast', { name: app.stageName })
            : t('admin.applications.rejectedToast', { name: app.stageName })),
        'success',
      );
      setReviewTarget(null);
      setReviewNotes('');
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.applications.reviewError'), 'error');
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
                <th>{t('admin.common.status')}</th>
                <th>{t('admin.common.actions')}</th>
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
                        <span className={styles.badge}>{app.genre || t('admin.applications.unspecified')}</span>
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
                          {t('admin.applications.viewLink')}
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
                            ? styles.badgeSuccess
                            : app.status === 'rejected'
                              ? styles.badgeDanger
                              : styles.badgeWarn
                        }`}
                      >
                        {t(`admin.moderation.${app.status}`, { defaultValue: app.status })}
                      </span>
                      {app.reviewerUsername && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                          {t('admin.applications.reviewedBy', { username: app.reviewerUsername })}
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
                            {t('admin.common.approve')}
                          </button>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            disabled={busyId === app.id}
                            onClick={() => openReviewModal(app, 'reject')}
                          >
                            {t('admin.common.reject')}
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {app.reviewNotes || t('admin.applications.reviewed')}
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
            background: 'var(--overlay-backdrop)',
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
              maxHeight: '90dvh',
              overflowY: 'auto',
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-strong)',
              borderRadius: 14,
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <h3 id="review-dialog-title" style={{ margin: 0, color: 'var(--text-primary)' }}>
              {reviewTarget.action === 'approve'
                ? t('admin.applications.confirmApproveTitle', { name: reviewTarget.app.stageName })
                : t('admin.applications.confirmRejectTitle', { name: reviewTarget.app.stageName })}
            </h3>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              {reviewTarget.action === 'approve'
                ? t('admin.applications.confirmApproveDesc', { username: reviewTarget.app.applicantUsername })
                : t('admin.applications.confirmRejectDesc', { username: reviewTarget.app.applicantUsername })}
            </p>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                {t('admin.applications.reviewNotesLabel')}
              </span>
              <textarea
                rows={3}
                className={styles.input}
                placeholder={
                  reviewTarget.action === 'approve'
                    ? t('admin.applications.approvePlaceholder')
                    : t('admin.applications.rejectPlaceholder')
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
                {t('admin.common.cancel')}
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
                  ? t('admin.dialog.processing')
                  : reviewTarget.action === 'approve'
                    ? t('admin.applications.confirmApproveBtn')
                    : t('admin.applications.confirmRejectBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminArtistApplicationsPage;
