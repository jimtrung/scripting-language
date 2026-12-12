import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { premiumApi, formatVnd, type PaymentRecord } from '../../api/premium.api';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import {
  ActivityHeatmap,
  DateRangeFilter,
  DonutChart,
  KpiCard,
  LineAreaChart,
  formatBucketLabel,
  formatBytes,
  formatDurationCompact,
} from './components/AdminCharts';
import chartStyles from './components/AdminCharts.module.css';
import styles from './AdminLayout.module.css';

const AdminDashboardPage = () => {
  const { t } = useTranslation();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [overview, setOverview] = useState<any>(null);
  const [streams, setStreams] = useState<any>(null);
  const [genres, setGenres] = useState<any>(null);
  const [recentUsers, setRecentUsers] = useState<any[]>([]);
  const [recentPayments, setRecentPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [ov, st, gn, usersData, paymentsData] = await Promise.all([
        adminApi.getAnalyticsOverview(rangeQuery),
        adminApi.getAnalyticsStreams(rangeQuery),
        adminApi.getAnalyticsGenres(rangeQuery),
        adminApi.getUsers().catch(() => []),
        premiumApi.adminGetPayments().catch(() => []),
      ]);
      setOverview(ov);
      setStreams(st);
      setGenres(gn);
      setRecentUsers(usersData.slice(0, 5));
      setRecentPayments(paymentsData.slice(0, 5));
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.dashboard.loadError'));
    } finally {
      setLoading(false);
    }
  }, [rangeQuery, t]);

  useEffect(() => {
    load();
  }, [load]);

  const kpis = overview?.kpis || {};
  const streamSeries = (streams?.streamsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket),
    value: Number(r.streams || 0),
  }));
  const durationSeries = (streams?.streamsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket),
    value: Number(r.durationSeconds || 0),
  }));
  const regSeries = (streams?.registrationsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket),
    value: Number(r.registrations || 0),
  }));
  const activeSeries = (streams?.streamsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket),
    value: Number(r.activeUsers || 0),
  }));
  const uploadSeries = (streams?.uploadsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket),
    value: Number(r.uploads || 0),
  }));
  const playlistSeries = (streams?.playlistsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket),
    value: Number(r.playlistsCreated || 0),
  }));
  const genreSlices = (genres?.genres || []).map((g: any) => ({
    label: g.genre,
    value: Number(g.streams || 0),
    sharePercent: Number(g.sharePercent || 0),
  }));

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.dashboard.overline')}</span>
          <h2 className={styles.pageTitle}>{t('common.dashboard')}</h2>
          <p className={styles.pageSub}>
            Real-time platform KPIs, streaming analytics, engagement trends, and content health.
          </p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={setRangeQuery} showGranularity />
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {t('admin.common.refresh')}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : (
        <>
          {/* 10 Platform KPI Cards */}
          <section className={chartStyles.kpiGrid} aria-label="Platform KPIs">
            <KpiCard
              label="Registered Users"
              value={kpis.totalUsers?.total ?? 0}
              sub={`+${kpis.totalUsers?.value ?? 0} in period`}
              changePercent={kpis.totalUsers?.changePercent}
              trend={kpis.totalUsers?.trend}
            />
            <KpiCard
              label="Active Users"
              value={kpis.activeUsers?.value ?? 0}
              sub="Distinct listeners"
              changePercent={kpis.activeUsers?.changePercent}
              trend={kpis.activeUsers?.trend}
            />
            <KpiCard
              label="Total Tracks"
              value={kpis.totalTracks?.total ?? 0}
              sub={`+${kpis.totalTracks?.value ?? 0} uploaded`}
              changePercent={kpis.totalTracks?.changePercent}
              trend={kpis.totalTracks?.trend}
            />
            <KpiCard
              label="Total Albums"
              value={kpis.totalAlbums?.total ?? 0}
              sub={`+${kpis.totalAlbums?.value ?? 0} in period`}
              changePercent={kpis.totalAlbums?.changePercent}
              trend={kpis.totalAlbums?.trend}
            />
            <KpiCard
              label="Total Artists"
              value={kpis.totalArtists?.total ?? 0}
              sub={`+${kpis.totalArtists?.value ?? 0} in period`}
              changePercent={kpis.totalArtists?.changePercent}
              trend={kpis.totalArtists?.trend}
            />
            <KpiCard
              label="Total Playlists"
              value={kpis.totalPlaylists?.total ?? 0}
              sub={`+${kpis.totalPlaylists?.value ?? 0} created`}
              changePercent={kpis.totalPlaylists?.changePercent}
              trend={kpis.totalPlaylists?.trend}
            />
            <KpiCard
              label="Listening Sessions"
              value={kpis.listeningSessions?.value ?? 0}
              sub="Selected period"
              changePercent={kpis.listeningSessions?.changePercent}
              trend={kpis.listeningSessions?.trend}
            />
            <KpiCard
              label="Qualified Streams"
              value={kpis.totalStreams?.value ?? 0}
              sub={`Lifetime: ${(kpis.totalStreams?.lifetime ?? 0).toLocaleString()}`}
              changePercent={kpis.totalStreams?.changePercent}
              trend={kpis.totalStreams?.trend}
            />
            <KpiCard
              label="Listening Duration"
              value={formatDurationCompact(kpis.listeningDurationSeconds?.value ?? 0)}
              sub="Accumulated playback"
              changePercent={kpis.listeningDurationSeconds?.changePercent}
              trend={kpis.listeningDurationSeconds?.trend}
            />
            <KpiCard
              label="Storage Usage"
              value={formatBytes(kpis.storageUsageBytes?.value ?? 0)}
              sub={`Audio: ${formatBytes(kpis.storageUsageBytes?.tracksBytes ?? 0)} · Backups: ${formatBytes(kpis.storageUsageBytes?.backupsBytes ?? 0)}`}
            />
          </section>

          {/* Streams & Listening Duration */}
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Streams Over Time</h3>
                <Link to="/admin/analytics" className={styles.btn}>Deep Dive</Link>
              </div>
              <LineAreaChart data={streamSeries} color="#D8FF4F" ariaLabel="Streams over time" />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Listening Duration Over Time</h3>
              </div>
              <LineAreaChart
                data={durationSeries}
                color="#8AB4FF"
                valueFormatter={formatDurationCompact}
                ariaLabel="Listening duration over time"
              />
            </section>
          </div>

          {/* Registrations & Active Users */}
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>New User Registrations</h3>
              </div>
              <LineAreaChart data={regSeries} color="#5FD7A5" ariaLabel="New registrations" />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Active Users Over Time</h3>
              </div>
              <LineAreaChart data={activeSeries} color="#FF6A4D" ariaLabel="Active users over time" />
            </section>
          </div>

          {/* Uploads, Playlists & Genres */}
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Track Uploads &amp; Playlist Creations</h3>
              </div>
              <p className={styles.pageSub} style={{ marginBottom: 8 }}>Track Uploads</p>
              <LineAreaChart data={uploadSeries} color="#E7C26B" height={130} ariaLabel="Track upload trends" />
              <p className={styles.pageSub} style={{ marginTop: 12, marginBottom: 8 }}>Playlists Created</p>
              <LineAreaChart data={playlistSeries} color="#B9A7FF" height={130} ariaLabel="Playlist creation trends" />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Most Popular Genres</h3>
                <Link to="/admin/analytics" className={styles.btn}>All Genres</Link>
              </div>
              <DonutChart slices={genreSlices} ariaLabel="Popular genres distribution" />
            </section>
          </div>

          {/* 7x24 Activity Heatmap */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h3 className={styles.cardTitle}>Listening Activity by Hour &amp; Day of Week</h3>
                <p className={styles.pageSub} style={{ marginTop: 2 }}>
                  UTC hour distribution across all qualified streams in the selected range.
                </p>
              </div>
            </div>
            <ActivityHeatmap cells={streams?.activityHeatmap || []} />
          </section>

          {/* Recent Users & Payments */}
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.recentUsers')}</h3>
                <Link to="/admin/users" className={styles.btn}>{t('admin.common.viewAll')}</Link>
              </div>
              {recentUsers.length === 0 ? (
                <AdminEmptyState title={t('admin.dashboard.emptyUsersTitle')} description={t('admin.dashboard.emptyUsersDesc')} />
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t('admin.users.colUser')}</th>
                        <th>{t('admin.users.colRole')}</th>
                        <th>{t('admin.common.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentUsers.map((u) => {
                        const verified = Boolean(u.isVerified ?? u.is_verified);
                        return (
                          <tr key={u.id}>
                            <td><strong>{u.username}</strong></td>
                            <td><span className={styles.badge}>{u.role || 'listener'}</span></td>
                            <td>
                              <span className={`${styles.badge} ${verified ? styles.badgeAccent : styles.badgeWarn}`}>
                                {verified ? t('admin.common.verified') : t('admin.common.pending')}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.recentPayments')}</h3>
                <Link to="/admin/premium" className={styles.btn}>{t('admin.common.viewAll')}</Link>
              </div>
              {recentPayments.length === 0 ? (
                <AdminEmptyState title={t('admin.dashboard.emptyPaymentsTitle')} description={t('admin.dashboard.emptyPaymentsDesc')} />
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t('admin.premium.colReference')}</th>
                        <th>{t('admin.premium.colAmount')}</th>
                        <th>{t('admin.common.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentPayments.map((p) => (
                        <tr key={p.id}>
                          <td className={styles.monoCell}>{p.referenceCode}</td>
                          <td className={styles.monoCell}>{formatVnd(p.amount)}</td>
                          <td><span className={styles.badge}>{p.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminDashboardPage;
