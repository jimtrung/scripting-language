import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { badgeClassForTone, getRoleBadgeTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

type AnalyticsTab = 'streams' | 'engagement' | 'genres';

const AdminAnalyticsPage = () => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const formatRole = (role?: string) => {
    const key = String(role || 'listener').toLowerCase();
    return t(`admin.common.${key}`, { defaultValue: role || 'listener' });
  };
  const formatGenre = (genre?: string) =>
    !genre || genre === 'Uncategorized' ? t('admin.analytics.uncategorized') : genre;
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
      setError(err?.response?.data?.message || t('admin.analytics.loadError'));
    } finally {
      setLoading(false);
    }
  }, [rangeQuery, t]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.analytics.overline')}</span>
          <h2 className={styles.pageTitle}>{t('admin.analytics.title')}</h2>
          <p className={styles.pageSub}>
            {t('admin.analytics.subtitle')}
          </p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={setRangeQuery} showGranularity />
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {t('admin.common.refresh')}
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
              ? t('admin.analytics.tabStreams')
              : tKey === 'engagement'
                ? t('admin.analytics.tabEngagement')
                : t('admin.analytics.tabGenres')}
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
                <h3 className={styles.cardTitle}>{t('admin.analytics.qualifiedStreams')}</h3>
              </div>
              <LineAreaChart
                data={(streams?.streamsOverTime || []).map((r: any) => ({
                  label: formatBucketLabel(r.bucket, lang),
                  value: Number(r.streams || 0),
                }))}
                ariaLabel={t('admin.analytics.qualifiedStreams')}
              />
            </section>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.analytics.listeningDuration')}</h3>
              </div>
              <LineAreaChart
                data={(streams?.streamsOverTime || []).map((r: any) => ({
                  label: formatBucketLabel(r.bucket, lang),
                  value: Number(r.durationSeconds || 0),
                }))}
                color="var(--chart-2)"
                valueFormatter={(v) => formatDurationCompact(v, lang)}
                ariaLabel={t('admin.analytics.listeningDuration')}
              />
            </section>
          </div>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>{t('admin.analytics.activityHeatmap')}</h3>
            </div>
            <ActivityHeatmap cells={streams?.activityHeatmap || []} />
          </section>
        </>
      ) : tab === 'engagement' ? (
        <>
          <section className={chartStyles.kpiGrid}>
            <KpiCard label={t('admin.analytics.dau')} value={listeners?.dau ?? 0} sub={t('admin.analytics.dauSub')} />
            <KpiCard label={t('admin.analytics.wau')} value={listeners?.wau ?? 0} sub={t('admin.analytics.wauSub')} />
            <KpiCard
              label={t('admin.analytics.mau')}
              value={listeners?.mau ?? 0}
              sub={t('admin.analytics.stickiness', { percent: listeners?.stickinessPercent ?? 0 })}
            />
            <KpiCard
              label={t('admin.analytics.newRegistrations')}
              value={listeners?.newRegistrations ?? 0}
              sub={t('admin.charts.selectedPeriod')}
            />
            <KpiCard
              label={t('admin.analytics.returningListeners')}
              value={listeners?.returningListeners ?? 0}
              sub={t('admin.analytics.returningSub')}
            />
            <KpiCard
              label={t('admin.analytics.avgListeningPerUser')}
              value={formatDurationCompact(listeners?.avgListeningSecondsPerUser ?? 0, lang)}
              sub={t('admin.analytics.avgSessionsSub', { count: listeners?.avgSessionsPerUser ?? 0 })}
            />
          </section>

          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.analytics.mostActiveListeners')}</h3>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('admin.analytics.colUsername')}</th>
                      <th>{t('admin.analytics.colRole')}</th>
                      <th>{t('admin.analytics.colStreams')}</th>
                      <th>{t('admin.analytics.colSessions')}</th>
                      <th>{t('admin.analytics.colListeningTime')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(listeners?.mostActiveUsers || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                          {t('admin.charts.noData')}
                        </td>
                      </tr>
                    ) : (
                      (listeners?.mostActiveUsers || []).map((u: any) => (
                        <tr key={u.id}>
                          <td><strong>{u.username}</strong></td>
                          <td>
                            <span className={badgeClassForTone(styles, getRoleBadgeTone(u.role))}>
                              {formatRole(u.role)}
                            </span>
                          </td>
                          <td className={styles.monoCell}>{Number(u.streams || 0).toLocaleString()}</td>
                          <td className={styles.monoCell}>{Number(u.sessions || 0).toLocaleString()}</td>
                          <td className={styles.monoCell}>{formatDurationCompact(u.durationSeconds, lang)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.analytics.weeklyCohortRetention')}</h3>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('admin.analytics.colCohortWeek')}</th>
                      <th>{t('admin.analytics.colUsers')}</th>
                      <th>{t('admin.analytics.colRetained7d')}</th>
                      <th>{t('admin.analytics.colRetained28d')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(listeners?.retentionCohorts || []).length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                          {t('admin.charts.noData')}
                        </td>
                      </tr>
                    ) : (
                      (listeners?.retentionCohorts || []).map((c: any) => {
                        const r7 = Number(c.retained7d ?? c.retained_7d ?? 0);
                        const r7Pct = Number(
                          c.retained7dPercent ?? c.retained_7dPercent ?? c.retained_7d_percent ?? 0,
                        );
                        const r28 = Number(c.retained28d ?? c.retained_28d ?? 0);
                        const r28Pct = Number(
                          c.retained28dPercent ?? c.retained_28dPercent ?? c.retained_28d_percent ?? 0,
                        );
                        return (
                          <tr key={c.cohortWeek}>
                            <td className={styles.monoCell}>{formatBucketLabel(c.cohortWeek, lang)}</td>
                            <td className={styles.monoCell}>{Number(c.cohortSize ?? 0)}</td>
                            <td className={styles.monoCell}>{r7} ({r7Pct}%)</td>
                            <td className={styles.monoCell}>{r28} ({r28Pct}%)</td>
                          </tr>
                        );
                      })
                    )}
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
              <h3 className={styles.cardTitle}>{t('admin.analytics.genreShare')}</h3>
            </div>
            <DonutChart
              slices={(genres?.genres || []).map((g: any) => ({
                label: formatGenre(g.genre),
                value: Number(g.streams || 0),
                sharePercent: Number(g.sharePercent || 0),
              }))}
              ariaLabel={t('admin.analytics.genreShare')}
            />
          </section>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>{t('admin.analytics.genreBreakdown')}</h3>
            </div>
            <HorizontalRankBars
              items={(genres?.genres || []).map((g: any) => ({
                id: g.genre,
                title: formatGenre(g.genre),
                subtitle: t('admin.analytics.genreSubtitle', {
                  tracks: g.trackCount,
                  listeners: g.uniqueListeners,
                }),
                value: Number(g.streams || 0),
              }))}
              valueFormatter={(v) => `${v.toLocaleString()} ${t('admin.charts.streamsUnit')}`}
              emptyText={t('admin.charts.noData')}
            />
          </section>
        </div>
      )}
    </div>
  );
};

export default AdminAnalyticsPage;
