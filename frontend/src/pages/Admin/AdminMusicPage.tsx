import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { AdminDialog, ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { DateRangeFilter, HorizontalRankBars, formatDurationCompact } from './components/AdminCharts';
import { badgeClassForTone, getStatusBadgeTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 15;

type PerfTab =
  | 'mostStreamed'
  | 'leastStreamed'
  | 'mostLiked'
  | 'mostSkipped'
  | 'highestCompletion'
  | 'gainingPopularity'
  | 'losingPopularity';

const AdminMusicPage = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('total_streams');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [perfTab, setPerfTab] = useState<PerfTab>('mostStreamed');
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [editTarget, setEditTarget] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ title: '', genre: '', status: 'published', isPremiumOnly: false });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getTracksAnalytics({
        ...rangeQuery,
        page,
        limit: PAGE_SIZE,
        search: search.trim() || undefined,
        status: statusFilter,
        sortBy,
        sortDir,
      });
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.music.loadError'));
    } finally {
      setLoading(false);
    }
  }, [rangeQuery, page, search, statusFilter, sortBy, sortDir, t]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await adminApi.deleteTrack(deleteTarget.id);
      notify(`Deleted track "${deleteTarget.title}"`, 'success');
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to delete track', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editTarget) return;
    setBusy(true);
    try {
      await adminApi.updateTrackMetadata(editTarget.id, {
        title: editForm.title.trim() || undefined,
        genre: editForm.genre.trim() || undefined,
        status: editForm.status,
        isPremiumOnly: editForm.isPremiumOnly,
      });
      notify(`Updated "${editForm.title}"`, 'success');
      setEditTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to update track', 'error');
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 };
  const perfList = (data?.performance?.[perfTab] || []).map((r: any) => ({
    id: r.id,
    title: r.title,
    subtitle: r.artistName,
    value:
      perfTab === 'mostLiked'
        ? Number(r.likeCount || 0)
        : perfTab === 'mostSkipped'
          ? Number(r.skipRate || 0)
          : perfTab === 'highestCompletion'
            ? Number(r.completionRate || 0)
            : perfTab === 'gainingPopularity' || perfTab === 'losingPopularity'
              ? Math.abs(Number(r.streamDelta || 0))
              : Number(r.totalStreams || 0),
  }));

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>TRACK ANALYTICS &amp; CATALOG</span>
          <h2 className={styles.pageTitle}>{t('common.manageMusic')}</h2>
          <p className={styles.pageSub}>
            Inspect track streams, completion/skip rates, likes, playlist adds, and moderate metadata.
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

      {/* Performance Rankings */}
      {!loading && data?.performance && (
        <section className={styles.card} style={{ marginBottom: 16 }}>
          <div className={styles.cardHeader}>
            <h3 className={styles.cardTitle}>Track Performance Rankings</h3>
            <div className={styles.toolbar}>
              {(
                [
                  ['mostStreamed', 'Most Streamed'],
                  ['leastStreamed', 'Least Streamed'],
                  ['mostLiked', 'Most Liked'],
                  ['mostSkipped', 'Most Skipped'],
                  ['highestCompletion', 'Top Completion'],
                  ['gainingPopularity', 'Trending Up'],
                  ['losingPopularity', 'Trending Down'],
                ] as Array<[PerfTab, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`${styles.btn} ${perfTab === key ? styles.btnPrimary : ''}`}
                  onClick={() => setPerfTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <HorizontalRankBars
            items={perfList}
            valueFormatter={(v) =>
              perfTab === 'mostSkipped' || perfTab === 'highestCompletion'
                ? `${v}%`
                : perfTab === 'mostLiked'
                  ? `${v} likes`
                  : `${v.toLocaleString()} streams`
            }
          />
        </section>
      )}

      {/* Filters */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.toolbar}>
            <input
              type="search"
              className={styles.input}
              placeholder="Search title, artist..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <select
              className={styles.select}
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Statuses</option>
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
              <option value="removed">Removed</option>
            </select>
          </div>
          <span className={styles.monoCell}>{pagination.total.toLocaleString()} tracks</span>
        </div>

        {loading ? (
          <AdminLoadingSkeleton rows={6} />
        ) : items.length === 0 ? (
          <AdminEmptyState title="No tracks found" description="Adjust your search or filter criteria." />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th onClick={() => toggleSort('title')} style={{ cursor: 'pointer' }}>Track</th>
                    <th>Genre</th>
                    <th onClick={() => toggleSort('total_streams')} style={{ cursor: 'pointer' }}>Streams</th>
                    <th onClick={() => toggleSort('unique_listeners')} style={{ cursor: 'pointer' }}>Listeners</th>
                    <th onClick={() => toggleSort('duration')} style={{ cursor: 'pointer' }}>Listen Time</th>
                    <th onClick={() => toggleSort('completion_rate')} style={{ cursor: 'pointer' }}>Complete %</th>
                    <th onClick={() => toggleSort('skip_rate')} style={{ cursor: 'pointer' }}>Skip %</th>
                    <th onClick={() => toggleSort('likes')} style={{ cursor: 'pointer' }}>Likes</th>
                    <th onClick={() => toggleSort('playlists')} style={{ cursor: 'pointer' }}>Playlists</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((tr: any) => (
                    <tr key={tr.id}>
                      <td>
                        <Link
                          to={`/admin/tracks/${encodeURIComponent(tr.id)}`}
                          style={{ color: 'var(--accent-primary)', fontWeight: 600, textDecoration: 'none' }}
                        >
                          {tr.title}
                        </Link>
                        <div className={styles.monoCell}>
                          {tr.artistName}
                        </div>
                      </td>
                      <td>{tr.genre}</td>
                      <td className={styles.monoCell}>{Number(tr.totalStreams || 0).toLocaleString()}</td>
                      <td className={styles.monoCell}>{Number(tr.uniqueListeners || 0).toLocaleString()}</td>
                      <td className={styles.monoCell}>{formatDurationCompact(tr.totalListenDuration)}</td>
                      <td className={styles.monoCell}>{tr.completionRate}%</td>
                      <td className={styles.monoCell}>{tr.skipRate}%</td>
                      <td className={styles.monoCell}>{tr.likeCount}</td>
                      <td className={styles.monoCell}>{tr.playlistAdditions}</td>
                      <td>
                        <span className={badgeClassForTone(styles, getStatusBadgeTone(tr.status))}>
                          {tr.status}
                        </span>
                      </td>
                      <td>
                        <div className={styles.toolbar}>
                          <button
                            type="button"
                            className={styles.btn}
                            onClick={() => {
                              setEditTarget(tr);
                              setEditForm({
                                title: tr.title || '',
                                genre: tr.genre === 'Uncategorized' ? '' : tr.genre || '',
                                status: tr.status || 'published',
                                isPremiumOnly: Boolean(tr.isPremiumOnly),
                              });
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            onClick={() => setDeleteTarget(tr)}
                          >
                            Delete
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

      {editTarget && (
        <AdminDialog
          open
          title={`Edit Track: ${editTarget.title}`}
          description="Update track metadata or publication status."
          onClose={() => setEditTarget(null)}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
            <input
              className={styles.input}
              placeholder="Title"
              value={editForm.title}
              onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))}
            />
            <input
              className={styles.input}
              placeholder="Genre"
              value={editForm.genre}
              onChange={(e) => setEditForm((f) => ({ ...f, genre: e.target.value }))}
            />
            <select
              className={styles.select}
              value={editForm.status}
              onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
            >
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
              <option value="removed">Removed</option>
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={editForm.isPremiumOnly}
                onChange={(e) => setEditForm((f) => ({ ...f, isPremiumOnly: e.target.checked }))}
              />
              Premium exclusive track
            </label>
            <div className={styles.toolbar} style={{ justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="button" className={styles.btn} onClick={() => setEditTarget(null)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={handleSaveEdit} disabled={busy}>
                {busy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </AdminDialog>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open
          title="Delete Track"
          description={`Permanently remove "${deleteTarget.title}"? This action is audited and cannot be undone.`}
          confirmLabel={busy ? 'Deleting...' : 'Delete'}
          danger
          busy={busy}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleDelete}
        />
      )}
    </div>
  );
};

export default AdminMusicPage;
