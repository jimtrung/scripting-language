import { useCallback, useEffect, useState } from 'react';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { DateRangeFilter, LineAreaChart, formatBucketLabel } from './components/AdminCharts';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 15;

const AdminAlbumsPage = () => {
  const { notify } = useAdminToast();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [data, setData] = useState<any>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getAlbumsAnalytics({
        ...rangeQuery,
        page,
        limit: PAGE_SIZE,
        search: search.trim() || undefined,
        status,
      });
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load album analytics');
    } finally {
      setLoading(false);
    }
  }, [rangeQuery, page, search, status]);

  useEffect(() => {
    load();
  }, [load]);

  const inspectAlbum = async (albumId: string) => {
    try {
      const detail = await adminApi.getAlbumDetailAnalytics(albumId, rangeQuery);
      setSelectedAlbum(detail);
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Could not load album detail', 'error');
    }
  };

  const handleStatusChange = async (albumId: string, nextStatus: string) => {
    try {
      await adminApi.updateAlbumAdmin(albumId, { status: nextStatus });
      notify(`Album status updated to ${nextStatus}`, 'success');
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to update album', 'error');
    }
  };

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>ALBUM ANALYTICS &amp; MANAGEMENT</span>
          <h2 className={styles.pageTitle}>Albums</h2>
          <p className={styles.pageSub}>
            Track album streams, average streams per track, top tracks, and publication status.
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

      {selectedAlbum && (
        <section className={styles.card} style={{ marginBottom: 16 }}>
          <div className={styles.cardHeader}>
            <div>
              <h3 className={styles.cardTitle}>
                {selectedAlbum.album?.title} — {selectedAlbum.album?.artistName}
              </h3>
              <p className={styles.pageSub}>
                {selectedAlbum.summary?.trackCount} tracks · {Number(selectedAlbum.summary?.totalStreams || 0).toLocaleString()} streams · Avg {selectedAlbum.summary?.avgStreamsPerTrack} / track
              </p>
            </div>
            <button type="button" className={styles.btn} onClick={() => setSelectedAlbum(null)}>
              Close
            </button>
          </div>
          <LineAreaChart
            data={(selectedAlbum.performanceOverTime || []).map((r: any) => ({
              label: formatBucketLabel(r.bucket),
              value: Number(r.streams || 0),
            }))}
            color="#E7C26B"
          />
        </section>
      )}

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.toolbar}>
            <input
              type="search"
              className={styles.input}
              placeholder="Search album or artist..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <select
              className={styles.select}
              aria-label="Filter by status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Statuses</option>
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
              <option value="removed">Removed</option>
            </select>
          </div>
          <span className={styles.monoCell}>{pagination.total.toLocaleString()} albums</span>
        </div>

        {loading ? (
          <AdminLoadingSkeleton rows={6} />
        ) : items.length === 0 ? (
          <AdminEmptyState title="No albums found" description="No albums match the current filters." />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Album</th>
                    <th>Artist</th>
                    <th>Tracks</th>
                    <th>Total Streams</th>
                    <th>Avg / Track</th>
                    <th>Top Track</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((al: any) => (
                    <tr key={al.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => inspectAlbum(al.id)}
                          style={{
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            color: 'var(--accent-primary)',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {al.title}
                        </button>
                      </td>
                      <td>{al.artistName}</td>
                      <td className={styles.monoCell}>{al.trackCount}</td>
                      <td className={styles.monoCell}>{Number(al.totalStreams || 0).toLocaleString()}</td>
                      <td className={styles.monoCell}>{al.avgStreamsPerTrack}</td>
                      <td>{al.topTrackTitle || '—'}</td>
                      <td><span className={styles.badge}>{al.status}</span></td>
                      <td>
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() =>
                            handleStatusChange(al.id, al.status === 'hidden' ? 'published' : 'hidden')
                          }
                        >
                          {al.status === 'hidden' ? 'Publish' : 'Hide'}
                        </button>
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
    </div>
  );
};

export default AdminAlbumsPage;
