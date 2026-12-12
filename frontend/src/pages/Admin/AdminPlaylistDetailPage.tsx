import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { AdminLoadingSkeleton, AdminErrorState } from './components/AdminState';
import {
  DateRangeFilter,
  KpiCard,
  LineAreaChart,
  formatBucketLabel,
  formatDurationCompact,
} from './components/AdminCharts';
import chartStyles from './components/AdminCharts.module.css';
import styles from './AdminLayout.module.css';

const AdminPlaylistDetailPage = () => {
  const { id } = useParams<{ id: string }>();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getPlaylistDetailAnalytics(id, rangeQuery);
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load playlist analytics');
    } finally {
      setLoading(false);
    }
  }, [id, rangeQuery]);

  useEffect(() => {
    load();
  }, [load]);

  const pl = data?.playlist;
  const summary = data?.summary;

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>PLAYLIST ANALYTICS</span>
          <h2 className={styles.pageTitle}>{pl?.name || 'Playlist Details'}</h2>
          <p className={styles.pageSub}>
            Creator: {pl?.creatorUsername || 'Unknown'} · {pl?.isPublic ? 'Public' : 'Private'} ·
            Status: {pl?.status || 'active'}
          </p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={setRangeQuery} showGranularity />
          <Link to="/admin/playlists" className={styles.btn}>Back to Playlists</Link>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : data ? (
        <>
          <section className={chartStyles.kpiGrid}>
            <KpiCard label="Playlist Streams" value={summary?.periodStreams ?? 0} />
            <KpiCard label="Unique Listeners" value={summary?.uniqueListeners ?? 0} />
            <KpiCard label="Listening Time" value={formatDurationCompact(summary?.totalListenDuration ?? 0)} />
            <KpiCard label="Tracks" value={summary?.trackCount ?? 0} />
          </section>

          <section className={styles.card} style={{ marginBottom: 16 }}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Playlist Engagement Over Time</h3>
            </div>
            <LineAreaChart
              data={(data.engagementOverTime || []).map((r: any) => ({
                label: formatBucketLabel(r.bucket),
                value: Number(r.streams || 0),
              }))}
              color="#B9A7FF"
            />
          </section>

          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Tracks &amp; Popularity</h3>
            </div>
            {data.privacyRestricted ? (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                Track list is hidden because this is a private playlist owned by another user.
              </p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Track</th>
                      <th>Artist</th>
                      <th>Playlist Streams</th>
                      <th>Total Streams</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.tracks || []).map((tr: any) => (
                      <tr key={tr.id}>
                        <td className={styles.monoCell}>{tr.position}</td>
                        <td>
                          <Link
                            to={`/admin/tracks/${encodeURIComponent(tr.id)}`}
                            style={{ color: 'var(--accent-primary)', textDecoration: 'none', fontWeight: 600 }}
                          >
                            {tr.title}
                          </Link>
                        </td>
                        <td>{tr.artistName}</td>
                        <td className={styles.monoCell}>{Number(tr.playlistStreams || 0).toLocaleString()}</td>
                        <td className={styles.monoCell}>{Number(tr.totalStreams || 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
};

export default AdminPlaylistDetailPage;
