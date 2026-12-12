import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { AdminLoadingSkeleton, AdminErrorState } from './components/AdminState';
import {
  DateRangeFilter,
  HorizontalRankBars,
  KpiCard,
  LineAreaChart,
  formatBucketLabel,
  formatDurationCompact,
} from './components/AdminCharts';
import chartStyles from './components/AdminCharts.module.css';
import styles from './AdminLayout.module.css';

const AdminTrackDetailPage = () => {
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
      const res = await adminApi.getTrackDetailAnalytics(id, rangeQuery);
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load track analytics');
    } finally {
      setLoading(false);
    }
  }, [id, rangeQuery]);

  useEffect(() => {
    load();
  }, [load]);

  const track = data?.track;
  const summary = data?.summary;

  return (
    <div>
      <header className={styles.pageHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {track?.coverUrl && (
            <img
              src={getCoverUrl(track.coverUrl)}
              alt={track.title}
              style={{ width: 64, height: 64, borderRadius: 8, objectFit: 'cover' }}
            />
          )}
          <div>
            <span className={styles.pageOverline}>TRACK ANALYTICS</span>
            <h2 className={styles.pageTitle}>{track?.title || 'Track Details'}</h2>
            <p className={styles.pageSub}>
              {track?.artistName || 'Unknown Artist'}
              {track?.albumTitle ? ` · ${track.albumTitle}` : ''} · {track?.genre || 'Uncategorized'} ·{' '}
              Status: {track?.status || 'published'}
            </p>
          </div>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={setRangeQuery} showGranularity />
          <Link to="/admin/music" className={styles.btn}>Back to Tracks</Link>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : data ? (
        <>
          <section className={chartStyles.kpiGrid}>
            <KpiCard label="Total Streams" value={summary?.lifetimeStreams ?? 0} sub={`${summary?.periodStreams ?? 0} in period`} />
            <KpiCard label="Unique Listeners" value={summary?.uniqueListeners ?? 0} />
            <KpiCard label="Total Listening Time" value={formatDurationCompact(summary?.totalListenDuration ?? 0)} sub={`Avg ${summary?.avgListenDuration ?? 0}s / play`} />
            <KpiCard label="Completion Rate" value={`${summary?.completionRate ?? 0}%`} />
            <KpiCard label="Skip Rate" value={`${summary?.skipRate ?? 0}%`} />
            <KpiCard label="Likes" value={summary?.likeCount ?? 0} sub={`${summary?.playlistAdditions ?? 0} playlist adds`} />
          </section>

          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Stream History</h3>
              </div>
              <LineAreaChart
                data={(data.streamHistory || []).map((r: any) => ({
                  label: formatBucketLabel(r.bucket),
                  value: Number(r.streams || 0),
                }))}
              />
            </section>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Unique Listeners Over Time</h3>
              </div>
              <LineAreaChart
                data={(data.streamHistory || []).map((r: any) => ({
                  label: formatBucketLabel(r.bucket),
                  value: Number(r.uniqueListeners || 0),
                }))}
                color="#8AB4FF"
              />
            </section>
          </div>

          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Listening Duration Distribution</h3>
              </div>
              <HorizontalRankBars
                items={(data.durationDistribution || []).map((b: any) => ({
                  id: b.label,
                  title: b.label,
                  value: Number(b.count || 0),
                }))}
                color="#5FD7A5"
                valueFormatter={(v) => `${v} plays`}
              />
            </section>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Likes Over Time</h3>
              </div>
              <LineAreaChart
                data={(data.likesOverTime || []).map((r: any) => ({
                  label: formatBucketLabel(r.bucket),
                  value: Number(r.likes || 0),
                }))}
                color="#FF6A4D"
              />
            </section>
          </div>

          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Recent Listening Activity</h3>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Listener</th>
                    <th>Event</th>
                    <th>Duration</th>
                    <th>Outcome</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.recentActivity || []).map((ev: any) => (
                    <tr key={ev.id}>
                      <td>{ev.listenerLabel}</td>
                      <td><span className={styles.badge}>{ev.eventType}</span></td>
                      <td className={styles.monoCell}>{formatDurationCompact(ev.listenDuration)}</td>
                      <td>
                        {ev.completed ? 'Completed' : ev.skipped ? 'Skipped' : 'Partial'}
                      </td>
                      <td className={styles.monoCell}>
                        {new Date(ev.listenedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
};

export default AdminTrackDetailPage;
