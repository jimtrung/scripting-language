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
import {
  badgeClassForTone,
  getRoleBadgeTone,
  getStatusBadgeTone,
} from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const AdminDashboardPage = () => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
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
    label: formatBucketLabel(r.bucket, lang),
    value: Number(r.streams || 0),
  }));
  const durationSeries = (streams?.streamsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket, lang),
    value: Number(r.durationSeconds || 0),
  }));
  const regSeries = (streams?.registrationsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket, lang),
    value: Number(r.registrations || 0),
  }));
  const activeSeries = (streams?.streamsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket, lang),
    value: Number(r.activeUsers || 0),
  }));
  const uploadSeries = (streams?.uploadsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket, lang),
    value: Number(r.uploads || 0),
  }));
  const playlistSeries = (streams?.playlistsOverTime || []).map((r: any) => ({
    label: formatBucketLabel(r.bucket, lang),
    value: Number(r.playlistsCreated || 0),
  }));
  const genreSlices = (genres?.genres || []).map((g: any) => ({
    label: !g.genre || g.genre === 'Uncategorized' ? t('admin.analytics.uncategorized') : g.genre,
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
            {t('admin.dashboard.overviewSubtitle')}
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
          {/* Platform KPI Cards */}
          <section className={chartStyles.kpiGrid} aria-label="Platform KPIs">
            <KpiCard
              label={t('admin.dashboard.kpiRegisteredUsers')}
              value={kpis.totalUsers?.total ?? 0}
              sub={t('admin.dashboard.kpiInPeriod', { count: kpis.totalUsers?.value ?? 0 })}
              changePercent={kpis.totalUsers?.changePercent}
              trend={kpis.totalUsers?.trend}
              accent="blue"
            />
            <KpiCard
              label={t('admin.dashboard.kpiActiveUsers')}
              value={kpis.activeUsers?.value ?? 0}
              sub={t('admin.dashboard.kpiDistinctListeners')}
              changePercent={kpis.activeUsers?.changePercent}
              trend={kpis.activeUsers?.trend}
              accent="green"
            />
            <KpiCard
              label={t('admin.dashboard.kpiTotalTracks')}
              value={kpis.totalTracks?.total ?? 0}
              sub={t('admin.dashboard.kpiUploaded', { count: kpis.totalTracks?.value ?? 0 })}
              changePercent={kpis.totalTracks?.changePercent}
              trend={kpis.totalTracks?.trend}
              accent="lime"
            />
            <KpiCard
              label={t('admin.dashboard.kpiTotalArtists')}
              value={kpis.totalArtists?.total ?? 0}
              sub={t('admin.dashboard.kpiInPeriod', { count: kpis.totalArtists?.value ?? 0 })}
              changePercent={kpis.totalArtists?.changePercent}
              trend={kpis.totalArtists?.trend}
              accent="purple"
            />
            <KpiCard
              label={t('admin.dashboard.kpiTotalPlaylists')}
              value={kpis.totalPlaylists?.total ?? 0}
              sub={t('admin.dashboard.kpiCreated', { count: kpis.totalPlaylists?.value ?? 0 })}
              changePercent={kpis.totalPlaylists?.changePercent}
              trend={kpis.totalPlaylists?.trend}
              accent="amber"
            />
            <KpiCard
              label={t('admin.dashboard.kpiListeningSessions')}
              value={kpis.listeningSessions?.value ?? 0}
              sub={t('admin.dashboard.kpiSelectedPeriod')}
              changePercent={kpis.listeningSessions?.changePercent}
              trend={kpis.listeningSessions?.trend}
              accent="purple"
            />
            <KpiCard
              label={t('admin.dashboard.kpiQualifiedStreams')}
              value={kpis.totalStreams?.value ?? 0}
              sub={t('admin.dashboard.kpiLifetime', {
                count: (kpis.totalStreams?.lifetime ?? 0).toLocaleString(),
              })}
              changePercent={kpis.totalStreams?.changePercent}
              trend={kpis.totalStreams?.trend}
              accent="lime"
            />
            <KpiCard
              label={t('admin.dashboard.kpiListeningDuration')}
              value={formatDurationCompact(kpis.listeningDurationSeconds?.value ?? 0, lang)}
              sub={t('admin.dashboard.kpiAccumulatedPlayback')}
              changePercent={kpis.listeningDurationSeconds?.changePercent}
              trend={kpis.listeningDurationSeconds?.trend}
              accent="blue"
            />
            <KpiCard
              label={t('admin.dashboard.kpiStorageUsage')}
              value={formatBytes(kpis.storageUsageBytes?.value ?? 0)}
              sub={t('admin.dashboard.kpiStorageBreakdown', {
                audio: formatBytes(kpis.storageUsageBytes?.tracksBytes ?? 0),
                backups: formatBytes(kpis.storageUsageBytes?.backupsBytes ?? 0),
              })}
              accent="neutral"
            />
          </section>

          {/* Streams & Listening Duration */}
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.streamsOverTime')}</h3>
                <Link to="/admin/analytics" className={styles.btn}>{t('admin.dashboard.deepDive')}</Link>
              </div>
              <LineAreaChart data={streamSeries} color="var(--chart-1)" ariaLabel={t('admin.dashboard.streamsOverTime')} />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.listeningDurationOverTime')}</h3>
              </div>
              <LineAreaChart
                data={durationSeries}
                color="var(--chart-2)"
                valueFormatter={(v) => formatDurationCompact(v, lang)}
                ariaLabel={t('admin.dashboard.listeningDurationOverTime')}
              />
            </section>
          </div>

          {/* Registrations & Active Users */}
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.newUserRegistrations')}</h3>
              </div>
              <LineAreaChart data={regSeries} color="var(--chart-3)" ariaLabel={t('admin.dashboard.newUserRegistrations')} />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.activeUsersOverTime')}</h3>
              </div>
              <LineAreaChart data={activeSeries} color="var(--chart-5)" ariaLabel={t('admin.dashboard.activeUsersOverTime')} />
            </section>
          </div>

          {/* Uploads, Playlists & Genres */}
          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.uploadsAndPlaylists')}</h3>
              </div>
              <p className={styles.pageSub} style={{ marginBottom: 8 }}>{t('admin.dashboard.trackUploads')}</p>
              <LineAreaChart data={uploadSeries} color="var(--chart-4)" height={130} ariaLabel={t('admin.dashboard.trackUploads')} />
              <p className={styles.pageSub} style={{ marginTop: 12, marginBottom: 8 }}>{t('admin.dashboard.playlistsCreated')}</p>
              <LineAreaChart data={playlistSeries} color="var(--chart-6)" height={130} ariaLabel={t('admin.dashboard.playlistsCreated')} />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.mostPopularGenres')}</h3>
                <Link to="/admin/analytics" className={styles.btn}>{t('admin.dashboard.allGenres')}</Link>
              </div>
              <DonutChart slices={genreSlices} ariaLabel={t('admin.dashboard.mostPopularGenres')} />
            </section>
          </div>

          {/* 7x24 Activity Heatmap */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.activityHeatmapTitle')}</h3>
                <p className={styles.pageSub} style={{ marginTop: 2 }}>
                  {t('admin.dashboard.activityHeatmapDesc')}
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
                            <td>
                              <span className={badgeClassForTone(styles, getRoleBadgeTone(u.role))}>
                                {t(`admin.common.${String(u.role || 'listener').toLowerCase()}`, { defaultValue: u.role || 'listener' })}
                              </span>
                            </td>
                            <td>
                              <span className={badgeClassForTone(styles, verified ? 'success' : 'warning')}>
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
                          <td>
                            <span className={badgeClassForTone(styles, getStatusBadgeTone(p.status))}>
                              {p.status}
                            </span>
                          </td>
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
