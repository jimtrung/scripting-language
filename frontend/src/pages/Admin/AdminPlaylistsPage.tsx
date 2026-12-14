import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { DateRangeFilter, HorizontalRankBars, formatDurationCompact } from './components/AdminCharts';
import { badgeClassForTone, getStatusBadgeTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 15;

const AdminPlaylistsPage = () => {
  const { notify } = useAdminToast();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [visibility, setVisibility] = useState('all');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [removeTarget, setRemoveTarget] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getPlaylistsAnalytics({
        ...rangeQuery,
        page,
        limit: PAGE_SIZE,
        search: search.trim() || undefined,
        visibility,
        status,
      });
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load playlist analytics');
    } finally {
      setLoading(false);
    }
  }, [rangeQuery, page, search, visibility, status]);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleStatus = async (pl: any, nextStatus: string) => {
    try {
      await adminApi.updatePlaylistAdmin(pl.id, { status: nextStatus });
      notify(`Playlist status updated to ${nextStatus}`, 'success');
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to update playlist', 'error');
    }
  };

  const handleRemove = async () => {
    if (!removeTarget) return;
    setBusy(true);
    try {
      await adminApi.deletePlaylistAdmin(removeTarget.id);
      notify('Playlist marked as removed', 'success');
      setRemoveTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to remove playlist', 'error');
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>PLAYLIST ANALYTICS &amp; MODERATION</span>
          <h2 className={styles.pageTitle}>Playlists</h2>
          <p className={styles.pageSub}>
            Monitor playlist performance, active creators, and moderate reported playlists while respecting privacy.
          </p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={(q) => { setRangeQuery(q); setPage(1); }} />
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            Refresh
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {!loading && (data?.topCreators || []).length > 0 && (
        <section className={styles.card} style={{ marginBottom: 16 }}>
          <div className={styles.cardHeader}>
            <h3 className={styles.cardTitle}>Most Active Playlist Creators</h3>
          </div>
          <HorizontalRankBars
            items={(data.topCreators || []).map((c: any) => ({
              id: c.id,
              title: c.username,
              subtitle: `${c.publicCount} public`,
              value: Number(c.playlistCount || 0),
            }))}
            color="#B9A7FF"
            valueFormatter={(v) => `${v} playlists`}
          />
        </section>
      )}

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.toolbar}>
            <input
              type="search"
              className={styles.input}
              placeholder="Search playlist or creator..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <select
              className={styles.select}
              aria-label="Visibility filter"
              value={visibility}
              onChange={(e) => {
                setVisibility(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Visibility</option>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
            <select
              className={styles.select}
              aria-label="Status filter"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="reported">Reported</option>
              <option value="hidden">Hidden</option>
              <option value="removed">Removed</option>
            </select>
          </div>
          <span className={styles.monoCell}>{pagination.total.toLocaleString()} playlists</span>
        </div>

        {loading ? (
          <AdminLoadingSkeleton rows={6} />
        ) : items.length === 0 ? (
          <AdminEmptyState title="No playlists found" description="Try adjusting your filters." />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Playlist</th>
                    <th>Creator</th>
                    <th>Visibility</th>
                    <th>Tracks</th>
                    <th>Streams</th>
                    <th>Listeners</th>
                    <th>Listen Time</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((pl: any) => (
                    <tr key={pl.id}>
                      <td>
                        <Link
                          to={`/admin/playlists/${encodeURIComponent(pl.id)}`}
                          style={{ color: 'var(--accent-primary)', fontWeight: 600, textDecoration: 'none' }}
                        >
                          {pl.name}
                        </Link>
                      </td>
                      <td>{pl.creatorUsername}</td>
                      <td>
                        <span className={`${styles.badge} ${pl.isPublic ? styles.badgeAccent : ''}`}>
                          {pl.isPublic ? 'Public' : 'Private'}
                        </span>
                      </td>
                      <td className={styles.monoCell}>{pl.trackCount}</td>
                      <td className={styles.monoCell}>{Number(pl.totalStreams || 0).toLocaleString()}</td>
                      <td className={styles.monoCell}>{Number(pl.uniqueListeners || 0).toLocaleString()}</td>
                      <td className={styles.monoCell}>{formatDurationCompact(pl.totalListenDuration)}</td>
                      <td>
                        <span className={badgeClassForTone(styles, getStatusBadgeTone(pl.status))}>
                          {pl.status}
                        </span>
                      </td>
                      <td>
                        <div className={styles.toolbar}>
                          {pl.status !== 'hidden' ? (
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={() => handleToggleStatus(pl, 'hidden')}
                            >
                              Hide
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={() => handleToggleStatus(pl, 'active')}
                            >
                              Restore
                            </button>
                          )}
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            onClick={() => setRemoveTarget(pl)}
                          >
                            Remove
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <AdminPagination
              page={pagination.page}
              pageSize={pagination.limit}
              total={pagination.total}
              onPageChange={setPage}
            />
          </>
        )}
      </section>

      {removeTarget && (
        <ConfirmDialog
          open
          title="Remove Playlist"
          description={`Soft-remove "${removeTarget.name}" according to platform policy?`}
          confirmLabel={busy ? 'Removing...' : 'Remove'}
          danger
          busy={busy}
          onCancel={() => setRemoveTarget(null)}
          onConfirm={handleRemove}
        />
      )}
    </div>
  );
};

export default AdminPlaylistsPage;
