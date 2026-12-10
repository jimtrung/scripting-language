import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminApi, type ModerationItem } from '../../api/admin.api';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import styles from './AdminLayout.module.css';

const AdminModerationPage = () => {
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
      setError(err?.response?.data?.message || 'Failed to load moderation queue.');
    } finally {
      setLoading(false);
    }
  }, []);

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
      notify(`Moderation item ${id} marked as ${action}.`, 'success');
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to submit moderation action.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>05 / Trust & Safety</span>
          <h2 className={styles.pageTitle}>Content Moderation</h2>
          <p className={styles.pageSub}>Review reported tracks and copyright flags.</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label="Filter moderation status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            Refresh
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={4} />
      ) : filtered.length === 0 ? (
        <AdminEmptyState
          icon="Check"
          title="Moderation queue is clear"
          description="No flagged content matches the selected status filter."
        />
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Item</th>
                <th>Type</th>
                <th>Artist</th>
                <th>Reason</th>
                <th>Status</th>
                <th>Actions</th>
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
                      {item.status}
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
                        Approve
                      </button>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        disabled={busyId === item.id}
                        onClick={() => handleAction(item.id, 'rejected')}
                      >
                        Reject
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
