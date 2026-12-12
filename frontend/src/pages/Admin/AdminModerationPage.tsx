import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi, type ModerationItem } from '../../api/admin.api';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import styles from './AdminLayout.module.css';

const AdminModerationPage = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [items, setItems] = useState<ModerationItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await adminApi.getModerationQueue();
      setItems(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.moderation.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(
    () =>
      items.filter(
        (item) => statusFilter === 'all' || item.status.toLowerCase() === statusFilter,
      ),
    [items, statusFilter],
  );

  const handleAction = async (id: string, action: 'approved' | 'rejected') => {
    setBusyId(id);
    try {
      await adminApi.handleModerationAction(id, action);
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: action } : item)),
      );
      notify(t('admin.moderation.actionSuccess'), 'success');
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.moderation.actionError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.moderation.overline')}</span>
          <h2 className={styles.pageTitle}>{t('admin.moderation.title')}</h2>
          <p className={styles.pageSub}>{t('admin.moderation.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label="Filter moderation status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">{t('admin.moderation.allStatuses')}</option>
            <option value="pending">{t('admin.moderation.pending')}</option>
            <option value="approved">{t('admin.moderation.approved')}</option>
            <option value="rejected">{t('admin.moderation.rejected')}</option>
          </select>
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {t('admin.common.refresh')}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={4} />
      ) : filtered.length === 0 ? (
        <AdminEmptyState
          icon="Check"
          title={t('admin.moderation.emptyTitle')}
          description={t('admin.moderation.emptyDesc')}
        />
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('admin.moderation.colItem')}</th>
                <th>{t('admin.moderation.colType')}</th>
                <th>{t('admin.music.colArtist')}</th>
                <th>{t('admin.moderation.colReason')}</th>
                <th>{t('admin.common.status')}</th>
                <th>{t('admin.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td><strong>{item.title}</strong></td>
                  <td><span className={styles.badge}>{item.type}</span></td>
                  <td>{item.artist}</td>
                  <td>{item.reason}</td>
                  <td>
                    <span
                      className={`${styles.badge} ${
                        item.status === 'approved'
                          ? styles.badgeAccent
                          : item.status === 'rejected'
                          ? styles.badgeDanger
                          : styles.badgeWarn
                      }`}
                    >
                      {t(`admin.moderation.${item.status}`, { defaultValue: item.status })}
                    </span>
                  </td>
                  <td>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        disabled={busyId === item.id}
                        onClick={() => handleAction(item.id, 'approved')}
                      >
                        {t('admin.common.approve')}
                      </button>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        disabled={busyId === item.id}
                        onClick={() => handleAction(item.id, 'rejected')}
                      >
                        {t('admin.common.reject')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default AdminModerationPage;
