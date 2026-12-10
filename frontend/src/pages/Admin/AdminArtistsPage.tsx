import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import { getCoverUrl } from '../../utils/urlUtil';
import styles from './AdminLayout.module.css';

const AdminArtistsPage = () => {
  const { t } = useTranslation();
  const [artists, setArtists] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const data = await adminApi.getArtists();
      setArtists(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load artists.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return artists.filter((a) => {
      const verified = Boolean(a.isVerified ?? a.is_verified);
      const matchesQ = !q || (a.name || '').toLowerCase().includes(q);
      const matchesStatus =
        filter === 'all' || (filter === 'verified' ? verified : !verified);
      return matchesQ && matchesStatus;
    });
  }, [artists, search, filter]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await adminApi.deleteArtist(deleteTarget.id);
      setFeedback(`Deleted artist "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to delete artist.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <h2 className={styles.pageTitle}>{t('common.manageArtists')}</h2>
          <p className={styles.pageSub}>{filtered.length} artists shown</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All Status</option>
            <option value="verified">Verified</option>
            <option value="pending">Unverified</option>
          </select>
          <input
            type="text"
            className={styles.input}
            placeholder="Search artists..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </header>

      {feedback && <div className={styles.feedback}>{feedback}</div>}
      {error && <div className={styles.errorBox}>{error}</div>}

      {loading ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading artists...</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Artist</th>
                <th>Followers</th>
                <th>Verification</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => {
                const verified = Boolean(a.isVerified ?? a.is_verified);
                const avatar = getCoverUrl(a.avatarUrl || a.avatar_url);
                const followers = a.followersCount ?? a.followers_count ?? a.followers ?? 0;
                return (
                  <tr key={a.id}>
                    <td>
                      <div className={styles.rowMedia}>
                        <span className={styles.avatar}>
                          {avatar ? (
                            <img src={avatar} alt={a.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            (a.name || '?').charAt(0).toUpperCase()
                          )}
                        </span>
                        <strong>{a.name}</strong>
                      </div>
                    </td>
                    <td>{Number(followers).toLocaleString()}</td>
                    <td>
                      <span className={`${styles.badge} ${verified ? styles.badgeAccent : styles.badgeWarn}`}>
                        {verified ? 'Verified' : 'Pending'}
                      </span>
                    </td>
                    <td>
                      <div className={styles.actions}>
                        <Link
                          to={`/profile/${encodeURIComponent(a.username || a.name || a.id)}`}
                          className={styles.btn}
                        >
                          View
                        </Link>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnDanger}`}
                          onClick={() => setDeleteTarget(a)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {deleteTarget && (
        <div className={styles.modalOverlay}>
          <div className={styles.modal}>
            <h3 className={styles.modalTitle}>Delete Artist</h3>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>
              Permanently delete artist <strong>{deleteTarget.name}</strong>?
            </p>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnDanger}`}
                disabled={busy}
                onClick={handleDelete}
              >
                {busy ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminArtistsPage;
