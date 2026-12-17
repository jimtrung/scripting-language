import React, { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  artistAnalyticsApi,
  type ArtistAnalyticsQuery,
  type ArtistEngagementResponse,
  type ArtistGranularity,
  type ArtistOverviewResponse,
  type ArtistRangePreset,
  type ArtistTrackDetailResponse,
  type ArtistTracksResponse,
  type ArtistTrackTimelineResponse,
  type MetricComparison,
} from '../../api/artist-analytics.api';
import {
  DonutChart,
  HorizontalRankBars,
  LineAreaChart,
  formatBucketLabel,
  formatDurationCompact,
} from '../Admin/components/AdminCharts';
import { Icon } from '../../components/Icons/Icons';
import { getCoverUrl } from '../../utils/urlUtil';
import styles from './ArtistAnalytics.module.css';

export type ArtistAnalyticsSection = 'overview' | 'tracks' | 'track-detail' | 'engagement';

const PRESETS: Array<{ id: ArtistRangePreset; label: string }> = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: '12m', label: 'Last 12 months' },
  { id: 'custom', label: 'Custom' },
];

function formatNumber(n?: number | null): string {
  return Number(n || 0).toLocaleString();
}

function renderTrendBadge(comp?: MetricComparison | null) {
  if (!comp) return null;
  if (!comp.hasComparison || comp.changePercent === null || comp.changePercent === undefined) {
    return <span className={styles.trendNeutral}>No prior baseline</span>;
  }
  const sign = comp.changePercent > 0 ? '+' : '';
  const cls =
    comp.trend === 'up'
      ? styles.trendUp
      : comp.trend === 'down'
      ? styles.trendDown
      : styles.trendNeutral;
  return (
    <span className={cls}>
      {sign}
      {comp.changePercent.toFixed(1)}%
    </span>
  );
}

function trackStatusClass(status?: string): string {
  if (status === 'hidden') return `${styles.statusBadge} ${styles.statusHidden}`;
  if (status === 'removed') return `${styles.statusBadge} ${styles.statusRemoved}`;
  return `${styles.statusBadge} ${styles.statusPublished}`;
}

const RangeControls: React.FC<{
  query: ArtistAnalyticsQuery;
  onChange: (next: ArtistAnalyticsQuery) => void;
  showGranularity?: boolean;
}> = ({ query, onChange, showGranularity = false }) => {
  const { t } = useTranslation();
  const active = query.range || '30d';
  const presetLabels: Record<ArtistRangePreset, string> = {
    '7d': t('admin.charts.7d'),
    '30d': t('admin.charts.30d'),
    '90d': t('admin.charts.90d'),
    '12m': t('admin.charts.12m'),
    custom: t('admin.charts.custom'),
  };
  return (
    <div className={styles.rangeGroup} role="group" aria-label="Analytics date range">
      {PRESETS.map((p) => (
        <button
          key={p.id}
          type="button"
          className={`${styles.rangeBtn} ${active === p.id ? styles.rangeBtnActive : ''}`}
          onClick={() => {
            if (p.id === 'custom') {
              const end = new Date().toISOString().slice(0, 10);
              const start = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
              onChange({
                ...query,
                range: 'custom',
                startDate: query.startDate || start,
                endDate: query.endDate || end,
              });
            } else {
              onChange({ ...query, range: p.id, startDate: undefined, endDate: undefined });
            }
          }}
        >
          {presetLabels[p.id] || p.label}
        </button>
      ))}
      {active === 'custom' && (
        <>
          <input
            type="date"
            aria-label="Start date"
            className={styles.input}
            value={(query.startDate || '').slice(0, 10)}
            onChange={(e) => onChange({ ...query, range: 'custom', startDate: e.target.value })}
          />
          <input
            type="date"
            aria-label="End date"
            className={styles.input}
            value={(query.endDate || '').slice(0, 10)}
            onChange={(e) => onChange({ ...query, range: 'custom', endDate: e.target.value })}
          />
        </>
      )}
      {showGranularity && (
        <select
          aria-label="Chart granularity"
          className={styles.input}
          value={query.granularity || ''}
          onChange={(e) =>
            onChange({
              ...query,
              granularity: (e.target.value || undefined) as ArtistGranularity | undefined,
            })
          }
        >
          <option value="">{t('admin.charts.autoInterval')}</option>
          <option value="day">{t('admin.charts.daily')}</option>
          <option value="week">{t('admin.charts.weekly')}</option>
          <option value="month">{t('admin.charts.monthly')}</option>
        </select>
      )}
    </div>
  );
};

interface Props {
  section: ArtistAnalyticsSection;
}

const ArtistAnalyticsPage: React.FC<Props> = ({ section }) => {
  const { t } = useTranslation();
  const { trackId } = useParams<{ trackId: string }>();
  const navigate = useNavigate();

  const [rangeQuery, setRangeQuery] = useState<ArtistAnalyticsQuery>({ range: '30d' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Overview state
  const [overview, setOverview] = useState<ArtistOverviewResponse | null>(null);
  const [topTracksPreview, setTopTracksPreview] = useState<ArtistTracksResponse | null>(null);

  // My Tracks state
  const [tracksData, setTracksData] = useState<ArtistTracksResponse | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'most_played' | 'most_liked' | 'recent_performance' | 'release_date'>(
    'most_played',
  );
  const [statusFilter, setStatusFilter] = useState('');
  const [releasedAfter, setReleasedAfter] = useState('');
  const [releasedBefore, setReleasedBefore] = useState('');
  const [tracksPage, setTracksPage] = useState(1);

  // Track Detail state
  const [trackDetail, setTrackDetail] = useState<ArtistTrackDetailResponse | null>(null);
  const [trackTimeline, setTrackTimeline] = useState<ArtistTrackTimelineResponse | null>(null);

  // Engagement state
  const [engagement, setEngagement] = useState<ArtistEngagementResponse | null>(null);

  const loadSection = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === 'overview') {
        const [ov, top] = await Promise.all([
          artistAnalyticsApi.getOverview(rangeQuery),
          artistAnalyticsApi.getTracks({ sort: 'most_played', page: 1, pageSize: 5 }),
        ]);
        setOverview(ov);
        setTopTracksPreview(top);
      } else if (section === 'tracks') {
        const res = await artistAnalyticsApi.getTracks({
          search: search.trim() || undefined,
          sort,
          status: statusFilter || undefined,
          releasedAfter: releasedAfter || undefined,
          releasedBefore: releasedBefore || undefined,
          page: tracksPage,
          pageSize: 12,
        });
        setTracksData(res);
      } else if (section === 'track-detail' && trackId) {
        const [detail, timeline] = await Promise.all([
          artistAnalyticsApi.getTrackDetail(trackId, rangeQuery),
          artistAnalyticsApi.getTrackTimeline(trackId, rangeQuery),
        ]);
        setTrackDetail(detail);
        setTrackTimeline(timeline);
      } else if (section === 'engagement') {
        const eng = await artistAnalyticsApi.getEngagement(rangeQuery);
        setEngagement(eng);
      }
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          'Unable to load artist analytics right now. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  }, [section, rangeQuery, search, sort, statusFilter, releasedAfter, releasedBefore, tracksPage, trackId]);

  useEffect(() => {
    loadSection();
  }, [loadSection]);

  useEffect(() => {
    setTracksPage(1);
  }, [search, sort, statusFilter, releasedAfter, releasedBefore]);

  const tabClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.navTab} ${isActive ? styles.navTabActive : ''}`;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.overline}>{t('artistAnalytics.overline')}</span>
          <h1 className={styles.title}>
            {section === 'overview'
              ? t('artistAnalytics.overviewTitle')
              : section === 'tracks'
              ? t('artistAnalytics.tracksTitle')
              : section === 'track-detail'
              ? trackDetail?.track?.title || t('artistAnalytics.trackDetailTitle')
              : t('artistAnalytics.engagementTitle')}
          </h1>
          <p className={styles.subtitle}>{t('artistAnalytics.subtitle')}</p>
        </div>
        <Link to="/artist/studio" className={styles.studioLink}>
          <Icon name="Mic" size={16} />
          <span>{t('artistAnalytics.manageStudio')}</span>
        </Link>
      </header>

      <nav className={styles.subnav} aria-label="Artist Analytics navigation">
        <div className={styles.navTabs}>
          <NavLink to="/artist/analytics" end className={tabClass}>
            {t('artistAnalytics.navOverview')}
          </NavLink>
          <NavLink to="/artist/analytics/tracks" end className={tabClass}>
            {t('artistAnalytics.navTracks')}
          </NavLink>
          {section === 'track-detail' && trackId && (
            <span className={`${styles.navTab} ${styles.navTabActive}`}>
              {t('artistAnalytics.navTrackAnalytics')}
            </span>
          )}
          <NavLink to="/artist/analytics/engagement" className={tabClass}>
            {t('artistAnalytics.navEngagement')}
          </NavLink>
        </div>
        {section !== 'tracks' && (
          <RangeControls
            query={rangeQuery}
            onChange={setRangeQuery}
            showGranularity={section === 'track-detail'}
          />
        )}
      </nav>

      {error && (
        <div className={styles.errorBox} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.rangeBtn} onClick={loadSection}>
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className={styles.kpiGrid} aria-busy="true" aria-label="Loading analytics">
          <div className={styles.skeleton} />
          <div className={styles.skeleton} />
          <div className={styles.skeleton} />
          <div className={styles.skeleton} />
        </div>
      ) : section === 'overview' && overview ? (
        <>
          <section className={styles.pulseStrip} aria-label="Recent playback pulse">
            <div className={styles.pulseCard}>
              <span className={styles.pulseLabel}>{t('artistAnalytics.playsToday')}</span>
              <strong className={styles.pulseValue}>{formatNumber(overview.kpis.playsToday)}</strong>
            </div>
            <div className={styles.pulseCard}>
              <span className={styles.pulseLabel}>{t('artistAnalytics.last7d')}</span>
              <strong className={styles.pulseValue}>
                {formatNumber(overview.kpis.playsLast7Days)}
              </strong>
            </div>
            <div className={styles.pulseCard}>
              <span className={styles.pulseLabel}>{t('artistAnalytics.last30d')}</span>
              <strong className={styles.pulseValue}>
                {formatNumber(overview.kpis.playsLast30Days)}
              </strong>
            </div>
            <div className={styles.pulseCard}>
              <span className={styles.pulseLabel}>{t('artistAnalytics.publishedTracks')}</span>
              <strong className={styles.pulseValue}>
                {formatNumber(overview.kpis.publishedTracks)}
              </strong>
            </div>
          </section>

          <section className={styles.kpiGrid}>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t('artistAnalytics.qualifiedPlays')}</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(overview.kpis.qualifiedPlays.value)}
                </strong>
                {renderTrendBadge(overview.kpis.qualifiedPlays)}
              </div>
              <span className={styles.kpiSub}>
                {formatNumber(overview.kpis.totalPlays.value)} total play events in period
              </span>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t('artistAnalytics.uniqueListeners')}</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(overview.kpis.uniqueListeners.value)}
                </strong>
                {renderTrendBadge(overview.kpis.uniqueListeners)}
              </div>
              <span className={styles.kpiSub}>
                +{formatNumber(overview.kpis.anonymousSessions)} anonymous sessions
              </span>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t('artistAnalytics.likes')}</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(overview.kpis.totalLikes.value)}
                </strong>
                {renderTrendBadge(overview.kpis.totalLikes)}
              </div>
              <span className={styles.kpiSub}>
                {formatNumber(overview.kpis.totalLikes.lifetime ?? overview.kpis.totalLikes.value)} lifetime likes
              </span>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t('artistAnalytics.playlistAdditions')}</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(overview.kpis.totalPlaylistAdditions.value)}
                </strong>
                {renderTrendBadge(overview.kpis.totalPlaylistAdditions)}
              </div>
              <span className={styles.kpiSub}>
                {formatNumber(
                  overview.kpis.totalPlaylistAdditions.lifetime ??
                    overview.kpis.totalPlaylistAdditions.value,
                )}{' '}
                lifetime saves
              </span>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t('artistAnalytics.avgListen')}</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatDurationCompact(overview.kpis.averageListeningDuration)}
                </strong>
              </div>
              <span className={styles.kpiSub}>Average per playback session</span>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t('artistAnalytics.completionRate')}</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue} style={{ color: 'var(--status-success, #5FD7A5)' }}>
                  {overview.kpis.completionRate}%
                </strong>
              </div>
              <span className={styles.kpiSub}>Skip rate: {overview.kpis.skipRate}%</span>
            </article>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>{t('artistAnalytics.topTracks')}</h2>
              <Link to="/artist/analytics/tracks" className={styles.trackTitleLink}>
                {t('artistAnalytics.viewAllTracks')}
              </Link>
            </div>
            {!topTracksPreview || topTracksPreview.items.length === 0 ? (
              <div className={styles.emptyBox}>
                <h3 className={styles.emptyTitle}>No tracks published yet</h3>
                <p className={styles.emptyDesc}>
                  Upload your first track in Artist Studio to start collecting real playback analytics.
                </p>
              </div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Track</th>
                      <th>Plays</th>
                      <th>Unique Listeners</th>
                      <th>Likes</th>
                      <th>Playlists</th>
                      <th>Avg Listen</th>
                      <th>Completion</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topTracksPreview.items.map((tr) => (
                      <tr
                        key={tr.id}
                        className={styles.clickableRow}
                        onClick={() => navigate(`/artist/analytics/tracks/${tr.id}`)}
                      >
                        <td>
                          <div className={styles.trackCell}>
                            <img
                              src={getCoverUrl(tr.coverUrl || undefined)}
                              alt={tr.title}
                              className={styles.cover}
                            />
                            <Link
                              to={`/artist/analytics/tracks/${tr.id}`}
                              className={styles.trackTitleLink}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {tr.title}
                            </Link>
                          </div>
                        </td>
                        <td>{formatNumber(tr.totalPlays)}</td>
                        <td>{formatNumber(tr.uniqueListeners)}</td>
                        <td>{formatNumber(tr.likes)}</td>
                        <td>{formatNumber(tr.playlistAdditions)}</td>
                        <td>{formatDurationCompact(tr.averageListeningDuration)}</td>
                        <td style={{ color: 'var(--status-success, #5FD7A5)', fontWeight: 600 }}>
                          {tr.completionRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : section === 'tracks' ? (
        <section className={styles.card}>
          <div className={styles.controlsBar}>
            <div className={styles.rangeGroup}>
              <input
                type="search"
                className={styles.input}
                placeholder="Search track title..."
                aria-label="Search track title"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ minWidth: 220 }}
              />
              <select
                className={styles.input}
                aria-label="Sort tracks"
                value={sort}
                onChange={(e) => setSort(e.target.value as any)}
              >
                <option value="most_played">Most Played</option>
                <option value="most_liked">Most Liked</option>
                <option value="recent_performance">Recent Performance (30d)</option>
                <option value="release_date">Release Date</option>
              </select>
              <select
                className={styles.input}
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="published">Published</option>
                <option value="hidden">Hidden</option>
                <option value="removed">Removed</option>
              </select>
            </div>
            <div className={styles.rangeGroup}>
              <input
                type="date"
                className={styles.input}
                aria-label="Released after"
                value={releasedAfter}
                onChange={(e) => setReleasedAfter(e.target.value)}
              />
              <input
                type="date"
                className={styles.input}
                aria-label="Released before"
                value={releasedBefore}
                onChange={(e) => setReleasedBefore(e.target.value)}
              />
            </div>
          </div>

          {!tracksData || tracksData.items.length === 0 ? (
            <div className={styles.emptyBox}>
              <h3 className={styles.emptyTitle}>No matching tracks</h3>
              <p className={styles.emptyDesc}>
                Try adjusting your search query or filters, or upload a new track in Artist Studio.
              </p>
            </div>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Track</th>
                      <th>Release Date</th>
                      <th>Status</th>
                      <th>Total Plays</th>
                      <th>Unique Listeners</th>
                      <th>Likes</th>
                      <th>Playlists</th>
                      <th>Avg Listen</th>
                      <th>Completion</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tracksData.items.map((tr) => (
                      <tr
                        key={tr.id}
                        className={styles.clickableRow}
                        onClick={() => navigate(`/artist/analytics/tracks/${tr.id}`)}
                      >
                        <td>
                          <div className={styles.trackCell}>
                            <img
                              src={getCoverUrl(tr.coverUrl || undefined)}
                              alt={tr.title}
                              className={styles.cover}
                            />
                            <Link
                              to={`/artist/analytics/tracks/${tr.id}`}
                              className={styles.trackTitleLink}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {tr.title}
                            </Link>
                          </div>
                        </td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
                          {new Date(tr.releaseDate).toLocaleDateString()}
                        </td>
                        <td>
                          <span className={trackStatusClass(tr.status)}>{tr.status}</span>
                        </td>
                        <td>{formatNumber(tr.totalPlays)}</td>
                        <td>{formatNumber(tr.uniqueListeners)}</td>
                        <td>{formatNumber(tr.likes)}</td>
                        <td>{formatNumber(tr.playlistAdditions)}</td>
                        <td>{formatDurationCompact(tr.averageListeningDuration)}</td>
                        <td style={{ color: 'var(--status-success, #5FD7A5)', fontWeight: 600 }}>
                          {tr.completionRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className={styles.pagination}>
                <span>
                  Showing {tracksData.items.length} of {tracksData.total} tracks
                </span>
                <div className={styles.rangeGroup}>
                  <button
                    type="button"
                    className={styles.rangeBtn}
                    disabled={tracksPage <= 1}
                    onClick={() => setTracksPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <span>Page {tracksPage}</span>
                  <button
                    type="button"
                    className={styles.rangeBtn}
                    disabled={tracksPage * tracksData.pageSize >= tracksData.total}
                    onClick={() => setTracksPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      ) : section === 'track-detail' && trackDetail ? (
        <>
          <section className={styles.trackHero}>
            <img
              src={getCoverUrl(trackDetail.track.coverUrl || undefined)}
              alt={trackDetail.track.title}
              className={styles.coverLg}
            />
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '1.35rem' }}>{trackDetail.track.title}</h2>
                <span className={trackStatusClass(trackDetail.track.status)}>
                  {trackDetail.track.status}
                </span>
              </div>
              <p className={styles.subtitle}>
                Released {new Date(trackDetail.track.releaseDate).toLocaleDateString()} · Duration{' '}
                {formatDurationCompact(trackDetail.track.duration)} · Lifetime plays:{' '}
                <strong>{formatNumber(trackDetail.track.lifetimePlays)}</strong>
              </p>
            </div>
            <Link to="/artist/analytics/tracks" className={styles.studioLink}>
              ← Back to My Tracks
            </Link>
          </section>

          <section className={styles.kpiGrid}>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Qualified Plays</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(trackDetail.metrics.qualifiedPlays.value)}
                </strong>
                {renderTrendBadge(trackDetail.metrics.qualifiedPlays)}
              </div>
              <span className={styles.kpiSub}>
                {formatNumber(trackDetail.metrics.totalPlayEvents.value)} total play events
              </span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Unique Listeners</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(trackDetail.metrics.uniqueListeners.value)}
                </strong>
                {renderTrendBadge(trackDetail.metrics.uniqueListeners)}
              </div>
              <span className={styles.kpiSub}>
                +{formatNumber(trackDetail.metrics.anonymousSessions)} anonymous sessions
              </span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Total Listening Time</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatDurationCompact(trackDetail.metrics.totalListeningTime)}
                </strong>
              </div>
              <span className={styles.kpiSub}>
                Avg {formatDurationCompact(trackDetail.metrics.averageListeningDuration)} / session
              </span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Completion / Skip Rate</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue} style={{ color: 'var(--status-success, #5FD7A5)' }}>
                  {trackDetail.metrics.completionRate}%
                </strong>
                <span className={styles.trendDown}>Skip {trackDetail.metrics.skipRate}%</span>
              </div>
              <span className={styles.kpiSub}>Of qualified plays in period</span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Likes</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(trackDetail.metrics.likes.value)}
                </strong>
                {renderTrendBadge(trackDetail.metrics.likes)}
              </div>
              <span className={styles.kpiSub}>
                {formatNumber(trackDetail.metrics.likes.lifetime ?? trackDetail.metrics.likes.value)} lifetime
              </span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Playlist Additions</span>
              <div className={styles.kpiValueRow}>
                <strong className={styles.kpiValue}>
                  {formatNumber(trackDetail.metrics.playlistAdditions.value)}
                </strong>
                {renderTrendBadge(trackDetail.metrics.playlistAdditions)}
              </div>
              <span className={styles.kpiSub}>
                {formatNumber(
                  trackDetail.metrics.playlistAdditions.lifetime ??
                    trackDetail.metrics.playlistAdditions.value,
                )}{' '}
                lifetime
              </span>
            </article>
          </section>

          {trackTimeline && (
            <div className={styles.twoCol}>
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Qualified Plays Over Time</h3>
                </div>
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({
                    label: formatBucketLabel(p.bucket),
                    value: p.qualifiedPlays,
                  }))}
                  color="#D8FF4F"
                  ariaLabel="Qualified plays over time"
                />
              </section>
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Unique Listeners Over Time</h3>
                </div>
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({
                    label: formatBucketLabel(p.bucket),
                    value: p.uniqueListeners,
                  }))}
                  color="#7DB4FF"
                  ariaLabel="Unique listeners over time"
                />
              </section>
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Listening Time Over Time</h3>
                </div>
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({
                    label: formatBucketLabel(p.bucket),
                    value: p.listeningTime,
                  }))}
                  color="#5FD7A5"
                  valueFormatter={(v) => formatDurationCompact(v)}
                  ariaLabel="Listening time over time"
                />
              </section>
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>Likes Over Time</h3>
                </div>
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({
                    label: formatBucketLabel(p.bucket),
                    value: p.likes,
                  }))}
                  color="#FF6A4D"
                  ariaLabel="Likes over time"
                />
              </section>
            </div>
          )}
        </>
      ) : section === 'engagement' && engagement ? (
        <>
          <section className={styles.kpiGrid}>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Qualified Plays</span>
              <strong className={styles.kpiValue}>
                {formatNumber(engagement.summary.qualifiedPlays)}
              </strong>
              <span className={styles.kpiSub}>
                {formatNumber(engagement.summary.totalPlayEvents)} total sessions
              </span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Likes</span>
              <strong className={styles.kpiValue} style={{ color: 'var(--accent-2, #FF6A4D)' }}>
                {formatNumber(engagement.summary.likes)}
              </strong>
              <span className={styles.kpiSub}>Within selected date range</span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Playlist Additions</span>
              <strong className={styles.kpiValue} style={{ color: 'var(--status-info, #7DB4FF)' }}>
                {formatNumber(engagement.summary.playlistAdditions)}
              </strong>
              <span className={styles.kpiSub}>Saves to listener playlists</span>
            </article>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Avg Listening Duration</span>
              <strong className={styles.kpiValue}>
                {formatDurationCompact(engagement.summary.averageListeningDuration)}
              </strong>
              <span className={styles.kpiSub}>
                Completion {engagement.summary.completionRate}% · Skip {engagement.summary.skipRate}%
              </span>
            </article>
          </section>

          <div className={styles.twoCol}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Completion vs Skip Breakdown</h3>
              </div>
              <DonutChart
                slices={[
                  { label: 'Completed (%)', value: engagement.summary.completionRate },
                  { label: 'Skipped (%)', value: engagement.summary.skipRate },
                  {
                    label: 'Partial (%)',
                    value: Math.max(
                      0,
                      Number(
                        (
                          100 -
                          engagement.summary.completionRate -
                          engagement.summary.skipRate
                        ).toFixed(1),
                      ),
                    ),
                  },
                ]}
              />
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>Top Engaged Tracks</h3>
              </div>
              <HorizontalRankBars
                items={engagement.topEngagedTracks.map((tr) => ({
                  id: tr.id,
                  title: tr.title,
                  subtitle: `${tr.likes} likes · ${tr.completionRate}% completion`,
                  value: tr.qualifiedPlays,
                }))}
              />
            </section>
          </div>

          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>How Metrics Are Calculated</h3>
            </div>
            <div className={styles.defGrid}>
              {Object.entries(engagement.metricDefinitions || {}).map(([key, desc]) => (
                <div key={key} className={styles.defItem}>
                  <div className={styles.defTerm}>{key.replace(/_/g, ' ')}</div>
                  <p className={styles.defDesc}>{desc}</p>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
};

export default ArtistAnalyticsPage;
