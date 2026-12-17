import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  artistAnalyticsApi,
  type ArtistAnalyticsQuery,
  type ArtistEngagementResponse,
  type ArtistOverviewResponse,
  type ArtistRangePreset,
  type ArtistTrackDetailResponse,
  type ArtistTrackPerformanceItem,
  type ArtistTracksResponse,
  type ArtistTrackTimelineResponse,
  type MetricComparison,
} from '../../api/artist-analytics.api';
import type { AnalyticsRangeQuery } from '../../api/admin.api';
import {
  CHART_PALETTE,
  DateRangeFilter,
  DonutChart,
  HorizontalRankBars,
  LineAreaChart,
  formatBucketLabel,
  formatDurationCompact,
} from '../Admin/components/AdminCharts';
import { AdminPagination } from '../Admin/components/AdminPagination';
import { Icon } from '../../components/Icons/Icons';
import { getCoverUrl } from '../../utils/urlUtil';
import {
  ArtistLayout,
  CardGrid,
  ChartContainer,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  SectionCard,
  SectionTabs,
  StatCard,
  StatGrid,
  StatusBadge,
  TrendIndicator,
  type TrendPolarity,
} from './components/ArtistUI';
import { artistUi, statusTone } from './components/artistUiUtils';
import styles from './ArtistAnalytics.module.css';

export type ArtistAnalyticsSection = 'overview' | 'tracks' | 'track-detail' | 'engagement';

const ARTIST_PRESETS: ArtistRangePreset[] = ['7d', '30d', '90d', '12m', 'custom'];
const TRACKS_PAGE_SIZE = 12;

function formatNumber(n?: number | null): string {
  return Number(n || 0).toLocaleString();
}

function trendFor(comp?: MetricComparison | null, polarity: TrendPolarity = 'higher-is-better') {
  if (!comp) return null;
  return (
    <TrendIndicator
      changePercent={comp.changePercent}
      hasComparison={comp.hasComparison}
      polarity={polarity}
    />
  );
}

/** Shared performance table used by Overview (preview) and My Tracks. */
const TrackPerformanceTable: React.FC<{
  items: ArtistTrackPerformanceItem[];
  showReleaseAndStatus?: boolean;
}> = ({ items, showReleaseAndStatus = false }) => {
  const navigate = useNavigate();
  return (
    <div className={artistUi.tableWrap}>
      <table className={artistUi.table}>
        <thead>
          <tr>
            <th scope="col">Track</th>
            {showReleaseAndStatus && <th scope="col">Release Date</th>}
            {showReleaseAndStatus && <th scope="col">Status</th>}
            <th scope="col" className={artistUi.num}>Plays</th>
            <th scope="col" className={artistUi.num}>Unique Listeners</th>
            <th scope="col" className={artistUi.num}>Likes</th>
            <th scope="col" className={artistUi.num}>Playlists</th>
            <th scope="col" className={artistUi.num}>Avg Listen</th>
            <th scope="col" className={artistUi.num}>Completion</th>
          </tr>
        </thead>
        <tbody>
          {items.map((tr) => (
            <tr
              key={tr.id}
              className={artistUi.clickableRow}
              onClick={() => navigate(`/artist/analytics/tracks/${tr.id}`)}
            >
              <td>
                <div className={styles.trackCell}>
                  <img
                    src={getCoverUrl(tr.coverUrl || undefined)}
                    alt=""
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
              {showReleaseAndStatus && (
                <td className={artistUi.muted}>{new Date(tr.releaseDate).toLocaleDateString()}</td>
              )}
              {showReleaseAndStatus && (
                <td>
                  <StatusBadge tone={statusTone(tr.status)}>{tr.status}</StatusBadge>
                </td>
              )}
              <td className={artistUi.num}>{formatNumber(tr.totalPlays)}</td>
              <td className={artistUi.num}>{formatNumber(tr.uniqueListeners)}</td>
              <td className={artistUi.num}>{formatNumber(tr.likes)}</td>
              <td className={artistUi.num}>{formatNumber(tr.playlistAdditions)}</td>
              <td className={artistUi.num}>{formatDurationCompact(tr.averageListeningDuration)}</td>
              <td className={artistUi.num}>{tr.completionRate}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

interface Props {
  section: ArtistAnalyticsSection;
}

const ArtistAnalyticsPage: React.FC<Props> = ({ section }) => {
  const { t, i18n } = useTranslation();
  const { trackId } = useParams<{ trackId: string }>();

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
          pageSize: TRACKS_PAGE_SIZE,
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

  const pageTitle =
    section === 'overview'
      ? t('artistAnalytics.overviewTitle')
      : section === 'tracks'
      ? t('artistAnalytics.tracksTitle')
      : section === 'track-detail'
      ? trackDetail?.track?.title || t('artistAnalytics.trackDetailTitle')
      : t('artistAnalytics.engagementTitle');

  const bucket = (raw: string) => formatBucketLabel(raw, i18n.language);
  const duration = (v: number) => formatDurationCompact(v, i18n.language);

  const tabs = [
    { id: 'overview', label: t('artistAnalytics.navOverview'), to: '/artist/analytics', end: true },
    { id: 'tracks', label: t('artistAnalytics.navTracks'), to: '/artist/analytics/tracks', end: true },
    ...(section === 'track-detail' && trackId
      ? [{ id: 'track-detail', label: t('artistAnalytics.navTrackAnalytics'), to: `/artist/analytics/tracks/${trackId}` }]
      : []),
    { id: 'engagement', label: t('artistAnalytics.navEngagement'), to: '/artist/analytics/engagement' },
  ];

  return (
    <ArtistLayout>
      <PageHeader
        overline={t('artistAnalytics.overline')}
        title={pageTitle}
        description={t('artistAnalytics.subtitle')}
        actions={
          <Link to="/artist/studio" className={artistUi.btn}>
            <Icon name="Mic" size={16} />
            <span>{t('artistAnalytics.manageStudio')}</span>
          </Link>
        }
      />

      <SectionTabs
        tabs={tabs}
        activeId={section}
        ariaLabel="Artist Analytics navigation"
        trailing={
          section !== 'tracks' ? (
            <DateRangeFilter
              value={rangeQuery as AnalyticsRangeQuery}
              onChange={(next) => setRangeQuery(next as ArtistAnalyticsQuery)}
              showGranularity={section === 'track-detail'}
              presetIds={ARTIST_PRESETS}
            />
          ) : null
        }
      />

      {error && <ErrorState message={error} onRetry={loadSection} />}

      {loading ? (
        <LoadingState label="Loading analytics" />
      ) : section === 'overview' && overview ? (
        <>
          <StatGrid ariaLabel="Recent playback pulse">
            <StatCard label={t('artistAnalytics.playsToday')} icon="Play" value={formatNumber(overview.kpis.playsToday)} />
            <StatCard label={t('artistAnalytics.last7d')} icon="Clock" value={formatNumber(overview.kpis.playsLast7Days)} />
            <StatCard label={t('artistAnalytics.last30d')} icon="Clock" value={formatNumber(overview.kpis.playsLast30Days)} />
            <StatCard
              label={t('artistAnalytics.publishedTracks')}
              icon="Music"
              value={formatNumber(overview.kpis.publishedTracks)}
              caption={`${formatNumber(overview.kpis.followersCount)} followers`}
            />
          </StatGrid>

          <StatGrid ariaLabel="Key performance indicators">
            <StatCard
              label={t('artistAnalytics.qualifiedPlays')}
              tooltip={overview.metricDefinitions?.qualified_play}
              value={formatNumber(overview.kpis.qualifiedPlays.value)}
              caption={`${formatNumber(overview.kpis.totalPlays.value)} total play events`}
              trend={trendFor(overview.kpis.qualifiedPlays)}
            />
            <StatCard
              label={t('artistAnalytics.uniqueListeners')}
              value={formatNumber(overview.kpis.uniqueListeners.value)}
              caption={`+${formatNumber(overview.kpis.anonymousSessions)} anonymous sessions`}
              trend={trendFor(overview.kpis.uniqueListeners)}
            />
            <StatCard
              label={t('artistAnalytics.likes')}
              value={formatNumber(overview.kpis.totalLikes.value)}
              caption={`${formatNumber(overview.kpis.totalLikes.lifetime ?? overview.kpis.totalLikes.value)} lifetime`}
              trend={trendFor(overview.kpis.totalLikes)}
            />
            <StatCard
              label={t('artistAnalytics.playlistAdditions')}
              value={formatNumber(overview.kpis.totalPlaylistAdditions.value)}
              caption={`${formatNumber(
                overview.kpis.totalPlaylistAdditions.lifetime ?? overview.kpis.totalPlaylistAdditions.value,
              )} lifetime`}
              trend={trendFor(overview.kpis.totalPlaylistAdditions)}
            />
            <StatCard
              label={t('artistAnalytics.avgListen')}
              value={duration(overview.kpis.averageListeningDuration)}
              caption="Average per playback session"
            />
            <StatCard
              label={t('artistAnalytics.completionRate')}
              value={`${overview.kpis.completionRate}%`}
              caption={`Skip rate ${overview.kpis.skipRate}%`}
            />
          </StatGrid>

          {!topTracksPreview || topTracksPreview.items.length === 0 ? (
            <SectionCard title={t('artistAnalytics.topTracks')}>
              <EmptyState
                title="No tracks published yet"
                description="Upload your first track in Artist Studio to start collecting real playback analytics."
                action={
                  <Link to="/artist/studio" className={artistUi.btn}>
                    {t('artistAnalytics.manageStudio')}
                  </Link>
                }
              />
            </SectionCard>
          ) : (
            <>
              <ChartContainer title={t('artistAnalytics.topTracks')} description="Total plays, all time">
                <HorizontalRankBars
                  items={topTracksPreview.items.map((tr) => ({
                    id: tr.id,
                    title: tr.title,
                    subtitle: `${formatNumber(tr.uniqueListeners)} listeners`,
                    value: tr.totalPlays,
                  }))}
                />
              </ChartContainer>
              <SectionCard
                title="Top Track Performance"
                actions={
                  <Link to="/artist/analytics/tracks" className={styles.trackTitleLink}>
                    {t('artistAnalytics.viewAllTracks')}
                  </Link>
                }
              >
                <TrackPerformanceTable items={topTracksPreview.items} />
              </SectionCard>
            </>
          )}
        </>
      ) : section === 'tracks' ? (
        <SectionCard>
          <div className={artistUi.filterBar} role="search">
            <input
              type="search"
              className={artistUi.searchControl}
              placeholder="Search track title..."
              aria-label="Search track title"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className={artistUi.control}
              aria-label="Sort tracks"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
            >
              <option value="most_played">Most Played</option>
              <option value="most_liked">Most Liked</option>
              <option value="recent_performance">Recent Performance (30d)</option>
              <option value="release_date">Release Date</option>
            </select>
            <select
              className={artistUi.control}
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
              <option value="removed">Removed</option>
            </select>
            <input
              type="date"
              className={artistUi.control}
              aria-label="Released after"
              value={releasedAfter}
              onChange={(e) => setReleasedAfter(e.target.value)}
            />
            <input
              type="date"
              className={artistUi.control}
              aria-label="Released before"
              value={releasedBefore}
              onChange={(e) => setReleasedBefore(e.target.value)}
            />
          </div>

          {!tracksData || tracksData.items.length === 0 ? (
            <EmptyState
              icon="Search"
              title="No matching tracks"
              description="Try adjusting your search query or filters, or upload a new track in Artist Studio."
            />
          ) : (
            <>
              <TrackPerformanceTable items={tracksData.items} showReleaseAndStatus />
              <AdminPagination
                page={tracksPage}
                pageSize={tracksData.pageSize || TRACKS_PAGE_SIZE}
                total={tracksData.total}
                onPageChange={setTracksPage}
              />
            </>
          )}
        </SectionCard>
      ) : section === 'track-detail' && trackDetail ? (
        <>
          <section className={styles.trackHero}>
            <img
              src={getCoverUrl(trackDetail.track.coverUrl || undefined)}
              alt=""
              className={styles.coverLg}
            />
            <div className={styles.trackHeroBody}>
              <div className={styles.trackHeroTitleRow}>
                <h2 className={artistUi.sectionTitle}>{trackDetail.track.title}</h2>
                <StatusBadge tone={statusTone(trackDetail.track.status)}>{trackDetail.track.status}</StatusBadge>
              </div>
              <p className={styles.trackHeroMeta}>
                Released {new Date(trackDetail.track.releaseDate).toLocaleDateString()} · Duration{' '}
                {duration(trackDetail.track.duration)} · Lifetime plays{' '}
                <strong>{formatNumber(trackDetail.track.lifetimePlays)}</strong>
              </p>
            </div>
            <Link to="/artist/analytics/tracks" className={artistUi.btn}>
              <Icon name="ChevronLeft" size={14} />
              <span>Back to My Tracks</span>
            </Link>
          </section>

          <StatGrid ariaLabel="Track performance indicators">
            <StatCard
              label="Qualified Plays"
              value={formatNumber(trackDetail.metrics.qualifiedPlays.value)}
              caption={`${formatNumber(trackDetail.metrics.totalPlayEvents.value)} total play events`}
              trend={trendFor(trackDetail.metrics.qualifiedPlays)}
            />
            <StatCard
              label="Unique Listeners"
              value={formatNumber(trackDetail.metrics.uniqueListeners.value)}
              caption={`+${formatNumber(trackDetail.metrics.anonymousSessions)} anonymous sessions`}
              trend={trendFor(trackDetail.metrics.uniqueListeners)}
            />
            <StatCard
              label="Total Listening Time"
              value={duration(trackDetail.metrics.totalListeningTime)}
              caption={`Avg ${duration(trackDetail.metrics.averageListeningDuration)} / session`}
            />
            <StatCard
              label="Completion Rate"
              value={`${trackDetail.metrics.completionRate}%`}
              caption={`Skip rate ${trackDetail.metrics.skipRate}% of qualified plays`}
            />
            <StatCard
              label="Likes"
              value={formatNumber(trackDetail.metrics.likes.value)}
              caption={`${formatNumber(trackDetail.metrics.likes.lifetime ?? trackDetail.metrics.likes.value)} lifetime`}
              trend={trendFor(trackDetail.metrics.likes)}
            />
            <StatCard
              label="Playlist Additions"
              value={formatNumber(trackDetail.metrics.playlistAdditions.value)}
              caption={`${formatNumber(
                trackDetail.metrics.playlistAdditions.lifetime ?? trackDetail.metrics.playlistAdditions.value,
              )} lifetime`}
              trend={trendFor(trackDetail.metrics.playlistAdditions)}
            />
          </StatGrid>

          {trackTimeline && (
            <CardGrid>
              <ChartContainer title="Qualified Plays Over Time">
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({ label: bucket(p.bucket), value: p.qualifiedPlays }))}
                  color={CHART_PALETTE[0]}
                  ariaLabel="Qualified plays over time"
                />
              </ChartContainer>
              <ChartContainer title="Unique Listeners Over Time">
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({ label: bucket(p.bucket), value: p.uniqueListeners }))}
                  color={CHART_PALETTE[1]}
                  ariaLabel="Unique listeners over time"
                />
              </ChartContainer>
              <ChartContainer title="Listening Time Over Time">
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({ label: bucket(p.bucket), value: p.listeningTime }))}
                  color={CHART_PALETTE[2]}
                  valueFormatter={duration}
                  ariaLabel="Listening time over time"
                />
              </ChartContainer>
              <ChartContainer title="Likes Over Time">
                <LineAreaChart
                  data={trackTimeline.series.map((p) => ({ label: bucket(p.bucket), value: p.likes }))}
                  color={CHART_PALETTE[3]}
                  ariaLabel="Likes over time"
                />
              </ChartContainer>
            </CardGrid>
          )}
        </>
      ) : section === 'engagement' && engagement ? (
        <>
          <StatGrid ariaLabel="Engagement summary">
            <StatCard
              label="Qualified Plays"
              value={formatNumber(engagement.summary.qualifiedPlays)}
              caption={`${formatNumber(engagement.summary.totalPlayEvents)} total sessions`}
            />
            <StatCard
              label="Likes"
              value={formatNumber(engagement.summary.likes)}
              caption="Within selected date range"
            />
            <StatCard
              label="Playlist Additions"
              value={formatNumber(engagement.summary.playlistAdditions)}
              caption="Saves to listener playlists"
            />
            <StatCard
              label="Avg Listening Duration"
              value={duration(engagement.summary.averageListeningDuration)}
              caption={`Completion ${engagement.summary.completionRate}% · Skip ${engagement.summary.skipRate}%`}
            />
          </StatGrid>

          <CardGrid>
            <ChartContainer title="Completion vs Skip Breakdown" description="Share of qualified plays">
              <DonutChart
                ariaLabel="Completion versus skip breakdown"
                centerLabel="% OF PLAYS"
                emptyText="No playback sessions in this period."
                colors={['var(--status-success)', 'var(--status-warning)', 'var(--status-error)']}
                slices={[
                  { label: 'Completed', value: engagement.summary.completionRate },
                  { label: 'Partial', value: Math.max(0, Number((100 - engagement.summary.completionRate - engagement.summary.skipRate).toFixed(1))) },
                  { label: 'Skipped', value: engagement.summary.skipRate },
                ]}
              />
            </ChartContainer>

            <ChartContainer title="Top Engaged Tracks" description="Qualified plays in period">
              <HorizontalRankBars
                emptyText="No engagement recorded in this period."
                items={engagement.topEngagedTracks.map((tr) => ({
                  id: tr.id,
                  title: tr.title,
                  subtitle: `${tr.likes} likes · ${tr.completionRate}% completion`,
                  value: tr.qualifiedPlays,
                }))}
              />
            </ChartContainer>
          </CardGrid>

          <SectionCard title="How Metrics Are Calculated">
            <div className={styles.defGrid}>
              {Object.entries(engagement.metricDefinitions || {}).map(([key, desc]) => (
                <div key={key} className={styles.defItem}>
                  <div className={styles.defTerm}>{key.replace(/_/g, ' ')}</div>
                  <p className={styles.defDesc}>{desc}</p>
                </div>
              ))}
            </div>
          </SectionCard>
        </>
      ) : null}
    </ArtistLayout>
  );
};

export default ArtistAnalyticsPage;
