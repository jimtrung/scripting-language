import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icons/Icons';
import { adminApi } from '../../api/admin.api';
import { getCoverUrl } from '../../utils/urlUtil';
import styles from './AdminLayout.module.css';

const AdminMusicPage = () => {
  const { t } = useTranslation();
  const [tracks, setTracks] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const data = await adminApi.getTracks();
      setTracks(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load tracks.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tracks.filter((tr) => {
      const title = (tr.title || '').toLowerCase();
      const artist = (tr.artistName || tr.artist_name || tr.artist?.name || '').toLowerCase();
      return !q || title.includes(q) || artist.includes(q);
    });
  }, [tracks, search]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await adminApi.deleteTrack(deleteTarget.id);
      setFeedback(`Deleted track "${deleteTarget.title}".`);
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to delete track.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <h2 className={styles.pageTitle}>{t('common.manageMusic')}</h2>
          <p className={styles.pageSub}>{filtered.length} tracks in catalog</p>
        </div>
        <div className={styles.toolbar}>
          <input
            type="text"
            className={styles.input}
            placeholder="Search tracks or artists..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </header>

      {feedback && <div className={styles.feedback}>{feedback}</div>}
      {error && <div className={styles.errorBox}>{error}</div>}

      {loading ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading music catalog...</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Track</th>
                <th>Artist</th>
                <th>Duration</th>
                <th>Access</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((tr) => {
                const cover = getCoverUrl(tr.coverUrl || tr.cover_url);
                const dur = Number(tr.duration || 0);
                const isPrem = Boolean(tr.isPremiumOnly ?? tr.is_premium_only);
                return (
                  <tr key={tr.id}>
                    <td>
                      <div className={styles.rowMedia}>
                        <span className={styles.coverThumb}>
                          {cover && !imgErrors[tr.id] ? (
                            <img
                              src={cover}
                              alt={tr.title}
                              onError={() => setImgErrors((prev) => ({ ...prev, [tr.id]: true }))}
                            />
                          ) : (
                            <Icon name="Music" size={16} />
                          )}
                        </span>
                        <strong>{tr.title}</strong>
                      </div>
                    </td>
                    <td>{tr.artistName || tr.artist_name || tr.artist?.name || 'Unknown'}</td>
                    <td>
                      {Math.floor(dur / 60)}:{String(dur % 60).padStart(2, '0')}
                    </td>
                    <td>
                      <span className={`${styles.badge} ${isPrem ? styles.badgeAccent : ''}`}>
                        {isPrem ? 'Premium Only' : 'Standard'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        onClick={() => setDeleteTarget(tr)}
                      >
                        Delete
                      </button>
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
            <h3 className={styles.modalTitle}>Delete Track</h3>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>
              Permanently delete track <strong>{deleteTarget.title}</strong>?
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

export default AdminMusicPage;
