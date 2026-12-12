import { useCallback, useEffect, useState } from 'react';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { AdminLoadingSkeleton, AdminErrorState } from './components/AdminState';
import {
  ActivityHeatmap,
  DateRangeFilter,
  DonutChart,
  HorizontalRankBars,
  KpiCard,
  LineAreaChart,
  formatBucketLabel,
  formatDurationCompact,
} from './components/AdminCharts';
import chartStyles from './components/AdminCharts.module.css';
import styles from './AdminLayout.module.css';

type AnalyticsTab = 'streams' | 'engagement' | 'genres';

const AdminAnalyticsPage = () => {
  const [tab, setTab] = useState<AnalyticsTab>('streams');
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [streams, setStreams] = useState<any>(null);
  const [listeners, setListeners] = useState<any>(null);
  const [genres, setGenres] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [st, li, gn] = await Promise.all([
        adminApi.getAnalyticsStreams(rangeQuery),
        adminApi.getAnalyticsListeners(rangeQuery),
        adminApi.getAnalyticsGenres(rangeQuery),
      ]);
      setStreams(st);
      setListeners(li);
      setGenres(gn);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }, [rangeQuery]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>ANALYTICS</span>
          <h2 className={styles.pageTitle}>Platform Analytics &amp; Engagement</h2>
          <p className={styles.pageSub}>
            Streams, DAU/WAU/MAU, user retention cohorts, listening heatmaps, and genre breakdown.
          </p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={setRangeQuery} showGranularity />
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            Refresh
          </button>
        </div>
      </header>

      <div className={styles.toolbar} style={{ marginBottom: 16 }}>
        {(['streams', 'engagement', 'genres'] as AnalyticsTab[]).map((tKey) => (
          <button
            key={tKey}
            type="button"
            className={`${styles.btn} ${tab === tKey ? styles.btnPrimary : ''}`}
            onClick={() => setTab(tKey)}
          >
            {tKey === 'streams'
              ? 'Streams & Activity'
              : tKey === 'engagement'
                ? 'Listeners & Retention'
                : 'Genres'}
          </button>
        ))}
      </div>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : tab === 'streams' ? (
        <>
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Qualified Streams</h3>
              </div>
              <LineAreaChart
                data={(streams?.streamsOverTime || []).map((r: any) => ({
                  label: formatBucketLabel(r.bucket),
                  value: Number(r.streams || 0),
                }))}
              />
            </section>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Listening Duration</h3>
              </div>
              <LineAreaChart
                data={(streams?.streamsOverTime || []).map((r: any) => ({
                  label: formatBucketLabel(r.bucket),
                  value: Number(r.durationSeconds || 0),
                }))}
                color="#8AB4FF"
                valueFormatter={formatDurationCompact}
              />
            </section>
          </div>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Activity Heatmap (Day × Hour UTC)</h3>
            </div>
            <ActivityHeatmap cells={streams?.activityHeatmap || []} />
          </section>
        </>
      ) : tab === 'engagement' ? (
        <>
          <section className={chartStyles.kpiGrid}>
            <KpiCard label="DAU (24h)" value={listeners?.dau ?? 0} sub="Daily active listeners" />
            <KpiCard label="WAU (7d)" value={listeners?.wau ?? 0} sub="Weekly active listeners" />
            <KpiCard label="MAU (30d)" value={listeners?.mau ?? 0} sub={`Stickiness: ${listeners?.stickinessPercent ?? 0}%`} />
            <KpiCard label="New Registrations" value={listeners?.newRegistrations ?? 0} sub="Selected period" />
            <KpiCard label="Returning Listeners" value={listeners?.returningListeners ?? 0} sub="Played before period" />
            <KpiCard
              label="Avg Listening / User"
              value={formatDurationCompact(listeners?.avgListeningSecondsPerUser ?? 0)}
              sub={`Avg ${listeners?.avgSessionsPerUser ?? 0} sessions / user`}
            />
          </section>

          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Most Active Listeners</h3>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Username</th>
                      <th>Role</th>
                      <th>Streams</th>
                      <th>Sessions</th>
                      <th>Listening Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(listeners?.mostActiveUsers || []).map((u: any) => (
                      <tr key={u.id}>
                        <td><strong>{u.username}</strong></td>
                        <td><span className={styles.badge}>{u.role}</span></td>
                        <td className={styles.monoCell}>{Number(u.streams || 0).toLocaleString()}</td>
                        <td className={styles.monoCell}>{Number(u.sessions || 0).toLocaleString()}</td>
                        <td className={styles.monoCell}>{formatDurationCompact(u.durationSeconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Weekly Cohort Retention</h3>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Cohort Week</th>
                      <th>Users</th>
                      <th>7d Retained</th>
                      <th>28d Retained</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(listeners?.retentionCohorts || []).map((c: any) => (
                      <tr key={c.cohortWeek}>
                        <td className={styles.monoCell}>{formatBucketLabel(c.cohortWeek)}</td>
                        <td className={styles.monoCell}>{c.cohortSize}</td>
                        <td className={styles.monoCell}>{c.retained7d} ({c.retained7dPercent}%)</td>
                        <td className={styles.monoCell}>{c.retained28d} ({c.retained28dPercent}%)</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      ) : (
        <div className={styles.twoColGrid}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Genre Share (Streams)</h3>
            </div>
            <DonutChart
              slices={(genres?.genres || []).map((g: any) => ({
                label: g.genre,
                value: Number(g.streams || 0),
                sharePercent: Number(g.sharePercent || 0),
              }))}
            />
          </section>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Genre Performance Breakdown</h3>
            </div>
            <HorizontalRankBars
              items={(genres?.genres || []).map((g: any) => ({
                id: g.genre,
                title: g.genre,
                subtitle: `${g.trackCount} tracks · ${g.uniqueListeners} listeners`,
                value: Number(g.streams || 0),
              }))}
              valueFormatter={(v) => `${v.toLocaleString()} streams`}
            />
          </section>
        </div>
      )}
    </div>
  );
};

export default AdminAnalyticsPage;
