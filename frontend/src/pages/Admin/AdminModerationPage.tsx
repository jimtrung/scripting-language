import { useCallback, useEffect, useState } from 'react';
import { adminApi, type ModerationItem } from '../../api/admin.api';
import styles from './AdminLayout.module.css';

const AdminModerationPage = () => {
  const [items, setItems] = useState<ModerationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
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

  const handleAction = async (id: string, action: 'approved' | 'rejected') => {
    setBusyId(id);
    setError(null);
    setFeedback(null);
    try {
      await adminApi.handleModerationAction(id, action);
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: action } : item)),
      );
      setFeedback(`Item ${id} marked as ${action}.`);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to submit moderation action.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <h2 className={styles.pageTitle}>Content Moderation</h2>
          <p className={styles.pageSub}>Review reported tracks and copyright flags.</p>
        </div>
      </header>

      {feedback && <div className={styles.feedback}>{feedback}</div>}
      {error && <div className={styles.errorBox}>{error}</div>}

      {loading ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading moderation queue...</p>
      ) : items.length === 0 ? (
        <div className={styles.card}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
            No items pending moderation.
          </p>
        </div>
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
              {items.map((item) => (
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
