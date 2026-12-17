import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  moderationApi,
  type ModeratorOverviewResponse,
  type ModeratorPlaylistItem,
  type ModeratorReportItem,
  type ModeratorTrackItem,
  type ModeratorUserItem,
} from '@/api/moderation.api';
import type { ModeratorContextValue } from './ModeratorLayout';
import { DonutChart, HorizontalRankBars } from '../Admin/components/AdminCharts';
import { getAudioUrl, getCoverUrl } from '@/utils/urlUtil';
import {
  Button,
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  FilterBar,
  FormField,
  LoadingState,
  NoticeBanner,
  PageContainer,
  PageHeader,
  PaginationBar,
  SearchInput,
  SectionCard,
  SelectInput,
  StatCard,
  StatusBadge,
} from './components/ModeratorUI';
import styles from './ModeratorLayout.module.css';

export type ModeratorSection =
  | 'overview'
  | 'tasks'
  | 'pending'
  | 'tracks'
  | 'track-detail'
  | 'reports'
  | 'report-detail'
  | 'playlists'
  | 'copyright'
  | 'artist-verification'
  | 'users'
  | 'suspended'
  | 'history'
  | 'analytics';

interface PendingConfirm {
  title: string;
  description: string;
  confirmLabel: string;
  variant: 'primary' | 'warn' | 'danger' | 'success';
  requireReason?: boolean;
  reasonPlaceholder?: string;
  onExecute: (reason: string) => Promise<void>;
}

const REPORT_CATEGORIES = [
  'COPYRIGHT_INFRINGEMENT',
  'UNAUTHORIZED_UPLOAD',
  'INCORRECT_ARTIST_ATTRIBUTION',
  'INAPPROPRIATE_CONTENT',
  'SPAM_MISLEADING',
  'DUPLICATE_TRACK',
  'INCORRECT_METADATA',
  'BROKEN_AUDIO',
  'OTHER',
] as const;

const ModeratorViews: React.FC<{ section: ModeratorSection }> = ({ section }) => {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { hasPermission } = useOutletContext<ModeratorContextValue>();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Overview
  const [overview, setOverview] = useState<ModeratorOverviewResponse | null>(null);

  // Reports
  const [reports, setReports] = useState<ModeratorReportItem[]>([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [reportDetail, setReportDetail] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Tracks
  const [tracks, setTracks] = useState<ModeratorTrackItem[]>([]);
  const [tracksTotal, setTracksTotal] = useState(0);
  const [trackDetail, setTrackDetail] = useState<any>(null);

  // Playlists
  const [playlists, setPlaylists] = useState<ModeratorPlaylistItem[]>([]);
  const [playlistsTotal, setPlaylistsTotal] = useState(0);

  // Artist applications
  const [applications, setApplications] = useState<any[]>([]);

  // Users
  const [users, setUsers] = useState<ModeratorUserItem[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [violationsView, setViolationsView] = useState<{ user: any; violations: any[] } | null>(null);

  // History & Analytics
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [analytics, setAnalytics] = useState<any>(null);

  // Action inputs & confirmation dialog
  const [reasonInput, setReasonInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [modalReason, setModalReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === 'overview') {
        setOverview(await moderationApi.getOverview());
      } else if (['reports', 'tasks', 'pending', 'copyright'].includes(section)) {
        const res = await moderationApi.listReports({
          search: search.trim() || undefined,
          status: section === 'pending' ? 'PENDING' : statusFilter !== 'all' ? statusFilter : undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          assignedToMe: section === 'tasks' ? true : undefined,
          copyrightOnly: section === 'copyright' ? true : undefined,
          page,
          pageSize: 15,
        });
        setReports(res.items || []);
        setReportsTotal(res.total || 0);
      } else if (section === 'report-detail' && id) {
        setReportDetail(await moderationApi.getReportDetail(id));
      } else if (section === 'tracks') {
        const res = await moderationApi.listTracks({
          search: search.trim() || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          page,
          pageSize: 15,
        });
        setTracks(res.items || []);
        setTracksTotal(res.total || (res.items || []).length);
      } else if (section === 'track-detail' && id) {
        setTrackDetail(await moderationApi.getTrackDetail(id));
      } else if (section === 'playlists') {
        const res = await moderationApi.listPlaylists({
          search: search.trim() || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          page,
          pageSize: 15,
        });
        setPlaylists(res.items || []);
        setPlaylistsTotal(res.total || (res.items || []).length);
      } else if (section === 'artist-verification') {
        setApplications(await moderationApi.listArtistApplications(statusFilter));
      } else if (section === 'users' || section === 'suspended') {
        const res = await moderationApi.listUsers({
          search: search.trim() || undefined,
          suspendedOnly: section === 'suspended' ? true : undefined,
          page,
          pageSize: 15,
        });
        setUsers(res.items || []);
        setUsersTotal(res.total || (res.items || []).length);
      } else if (section === 'history') {
        const res = await moderationApi.getPersonalHistory({ page, pageSize: 20 });
        setHistoryItems(res.items || []);
        setHistoryTotal(res.total || (res.items || []).length);
      } else if (section === 'analytics') {
        setAnalytics(await moderationApi.getAnalytics());
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Unable to load moderation data.');
    } finally {
      setLoading(false);
    }
  }, [section, id, search, statusFilter, categoryFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
    setNotice(null);
  }, [section, search, statusFilter, categoryFilter]);

  useEffect(() => {
    setSearch('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setReasonInput('');
    setNoteInput('');
    setViolationsView(null);
  }, [section]);

  const runAction = async (fn: () => Promise<any>, successMsg: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(successMsg);
      setReasonInput('');
      setNoteInput('');
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const openConfirm = (cfg: PendingConfirm, initialReason = '') => {
    setModalReason(initialReason);
    setConfirmState(cfg);
  };

  const handleConfirmExecute = async () => {
    if (!confirmState) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await confirmState.onExecute(modalReason.trim());
      setConfirmState(null);
      setModalReason('');
    } finally {
      setBusy(false);
    }
  };

  const categoryLabel = (cat: string) =>
    t(`moderator.categories.${cat}`, { defaultValue: String(cat || '').replace(/_/g, ' ') });

  return (
    <PageContainer>
      {error && <ErrorState message={error} onRetry={load} />}
      {notice && <NoticeBanner message={notice} onDismiss={() => setNotice(null)} />}

      {loading ? (
        <LoadingState rows={6} />
      ) : section === 'overview' && overview ? (
        <>
          <PageHeader
            overline={t('moderator.overviewOverline')}
            title={t('moderator.overviewTitle')}
            description={t('moderator.overviewSubtitle')}
            actions={<Button onClick={load}>{t('moderator.refresh')}</Button>}
          />

          <section className={styles.statsGrid} aria-label="Moderation metrics">
            <StatCard
              label={t('moderator.kpiPendingReports')}
              value={overview.kpis.pendingReports}
              icon="AlertTriangle"
              tone="warn"
            />
            <StatCard
              label={t('moderator.kpiPendingTracks')}
              value={overview.kpis.pendingTrackReviews}
              icon="Music"
            />
            <StatCard
              label={t('moderator.kpiAssigned')}
              value={overview.kpis.assignedTasks}
              icon="CheckCheck"
              tone="accent"
            />
            <StatCard
              label={t('moderator.kpiResolved')}
              value={overview.kpis.resolvedReports}
              icon="Check"
              tone="success"
            />
            <StatCard
              label={t('moderator.kpiAvgResolution')}
              value={
                overview.kpis.avgResolutionHours !== null
                  ? `${overview.kpis.avgResolutionHours}h`
                  : 'N/A'
              }
              icon="Clock"
            />
            <StatCard
              label={t('moderator.kpiArtistApps')}
              value={overview.kpis.pendingArtistApplications}
              icon="Mic"
            />
          </section>

          <SectionCard
            title={t('moderator.recentActions')}
            action={
              <Link to="/moderator/history" className={`${styles.btn} ${styles.btnSm}`}>
                {t('moderator.fullHistory')}
              </Link>
            }
          >
            {overview.recentActions.length === 0 ? (
              <EmptyState
                icon="Library"
                title={t('moderator.noHistoryTitle')}
                description={t('moderator.noActions')}
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('moderator.colAction')}</th>
                      <th>{t('moderator.colTarget')}</th>
                      <th>{t('moderator.colReason')}</th>
                      <th>{t('moderator.colTimestamp')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recentActions.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <StatusBadge status={a.action} label={a.action} tone="info" />
                        </td>
                        <td>
                          <span className={styles.cellPrimary}>{a.targetType}</span>
                          {a.targetId && (
                            <span className={styles.cellMono}> ({String(a.targetId).slice(0, 8)})</span>
                          )}
                        </td>
                        <td className={styles.cellSecondary}>{a.detailsJson?.reason || '—'}</td>
                        <td className={styles.cellMono}>
                          {new Date(a.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </>
      ) : ['reports', 'tasks', 'pending', 'copyright'].includes(section) ? (
        <>
          <PageHeader
            overline={t('moderator.queueOverline')}
            title={
              section === 'tasks'
                ? t('moderator.myTasksTitle')
                : section === 'pending'
                ? t('moderator.pendingTitle')
                : section === 'copyright'
                ? t('moderator.copyrightTitle')
                : t('moderator.reportedTracksTitle')
            }
            description={
              section === 'tasks'
                ? t('moderator.myTasksSub')
                : section === 'pending'
                ? t('moderator.pendingSub')
                : section === 'copyright'
                ? t('moderator.copyrightSub')
                : t('moderator.reportedTracksSub')
            }
          />

          <SectionCard>
            <FilterBar>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={t('moderator.searchReports')}
              />
              <div className={styles.toolbar}>
                {section !== 'pending' && (
                  <SelectInput
                    aria-label={t('moderator.colStatus')}
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <option value="all">{t('moderator.allStatuses')}</option>
                    <option value="PENDING">{t('moderator.statusLabels.PENDING')}</option>
                    <option value="UNDER_REVIEW">{t('moderator.statusLabels.UNDER_REVIEW')}</option>
                    <option value="RESOLVED">{t('moderator.statusLabels.RESOLVED')}</option>
                    <option value="DISMISSED">{t('moderator.statusLabels.DISMISSED')}</option>
                  </SelectInput>
                )}
                {section !== 'copyright' && (
                  <SelectInput
                    aria-label={t('moderator.colCategory')}
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    <option value="all">{t('moderator.allCategories')}</option>
                    {REPORT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {categoryLabel(cat)}
                      </option>
                    ))}
                  </SelectInput>
                )}
              </div>
            </FilterBar>

            {reports.length === 0 ? (
              <EmptyState
                icon="Check"
                title={t('moderator.noReports')}
                description={t('moderator.pendingSub')}
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('moderator.colTrack')}</th>
                      <th>{t('moderator.colCategory')}</th>
                      <th>{t('moderator.colPriority')}</th>
                      <th>{t('moderator.colStatus')}</th>
                      <th>{t('moderator.colAssigned')}</th>
                      <th>{t('moderator.colSubmitted')}</th>
                      <th>{t('moderator.colAction')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <div className={styles.rowMedia}>
                            <img
                              src={getCoverUrl(r.trackCoverUrl || undefined)}
                              alt={r.trackTitle}
                              className={styles.thumb}
                            />
                            <div>
                              <div className={styles.cellPrimary}>{r.trackTitle}</div>
                              <div className={styles.cellSecondary}>{r.artistName}</div>
                            </div>
                          </div>
                        </td>
                        <td>{categoryLabel(r.category)}</td>
                        <td>
                          <StatusBadge status={r.escalatedToAdmin ? 'ESCALATED' : r.priority} />
                        </td>
                        <td>
                          <StatusBadge status={r.status} />
                        </td>
                        <td className={styles.cellSecondary}>
                          {r.assignedModeratorUsername || t('moderator.unassigned')}
                        </td>
                        <td className={styles.cellMono}>
                          {new Date(r.createdAt).toLocaleDateString()}
                        </td>
                        <td>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => navigate(`/moderator/reports/${r.id}`)}
                          >
                            {t('moderator.review')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <PaginationBar
                  page={page}
                  pageSize={15}
                  total={reportsTotal}
                  onPageChange={setPage}
                />
              </div>
            )}
          </SectionCard>
        </>
      ) : section === 'report-detail' && reportDetail ? (
        <>
          <PageHeader
            overline={t('moderator.reportOverline')}
            title={reportDetail.track?.title || t('moderator.reportedTracksTitle')}
            description={
              <div className={styles.pageSubMeta}>
                <span>
                  {t('moderator.colCategory')}: <strong>{categoryLabel(reportDetail.category)}</strong>
                </span>
                <span>·</span>
                <span>{t('moderator.colStatus')}:</span>
                <StatusBadge status={reportDetail.status} />
              </div>
            }
            actions={
              <Link to="/moderator/reports" className={styles.btn}>
                {t('moderator.backToQueue')}
              </Link>
            }
          />

          <div className={styles.twoCol}>
            <SectionCard title={t('moderator.evidenceTitle')}>
              <div className={styles.stackMd}>
                {reportDetail.track && (
                  <div className={styles.stackMd}>
                    <div className={styles.rowMedia}>
                      <img
                        src={getCoverUrl(reportDetail.track.coverUrl || undefined)}
                        alt={reportDetail.track.title}
                        className={`${styles.thumb} ${styles.thumbMd}`}
                      />
                      <div className={styles.stackSm}>
                        <div className={styles.cellPrimary}>{reportDetail.track.title}</div>
                        <div className={styles.cellSecondary}>
                          {t('moderator.colArtist')}: {reportDetail.track.artist?.name || 'Unknown'} ·{' '}
                          <StatusBadge status={reportDetail.track.status} />
                        </div>
                        <Link
                          to={`/moderator/tracks/${reportDetail.track.id}`}
                          className={styles.inlineLink}
                        >
                          {t('moderator.openTrackReview')}
                        </Link>
                      </div>
                    </div>
                    {reportDetail.track.audioUrl && (
                      <audio
                        controls
                        src={getAudioUrl(reportDetail.track.audioUrl)}
                        className={styles.audioPlayer}
                      />
                    )}
                  </div>
                )}

                <p className={styles.bodyText}>
                  <strong>{t('moderator.descriptionLabel')}:</strong>{' '}
                  {reportDetail.description || t('moderator.noDescription')}
                </p>

                {reportDetail.rightsClaimInfo &&
                  Object.keys(reportDetail.rightsClaimInfo).length > 0 && (
                    <pre className={styles.evidenceBlock}>
                      {JSON.stringify(reportDetail.rightsClaimInfo, null, 2)}
                    </pre>
                  )}

                <p className={styles.captionText}>
                  {t('moderator.reporterInternal')}{' '}
                  <strong>{reportDetail.reporter?.username || 'Anonymous'}</strong>
                </p>
              </div>
            </SectionCard>

            <SectionCard title={t('moderator.actionsTitle')}>
              <div className={styles.stackMd}>
                <FormField label={t('moderator.reasonPrompt')}>
                  <textarea
                    className={styles.textarea}
                    placeholder={t('moderator.reasonPlaceholder')}
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                  />
                </FormField>

                <div className={styles.toolbar}>
                  {hasPermission('reports.review') && (
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          () => moderationApi.assignReportToSelf(reportDetail.id),
                          'Assigned report to you.',
                        )
                      }
                    >
                      {t('moderator.assignToSelf')}
                    </Button>
                  )}
                  {hasPermission('reports.resolve') && (
                    <Button
                      variant="success"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          () =>
                            moderationApi.updateReportStatus(
                              reportDetail.id,
                              'RESOLVED',
                              reasonInput,
                            ),
                          'Report resolved.',
                        )
                      }
                    >
                      {t('moderator.resolve')}
                    </Button>
                  )}
                  {hasPermission('reports.dismiss') && (
                    <Button
                      variant="warn"
                      disabled={busy}
                      onClick={() =>
                        openConfirm(
                          {
                            title: t('moderator.dismiss'),
                            description: t('moderator.confirmActionDesc'),
                            confirmLabel: t('moderator.dismiss'),
                            variant: 'warn',
                            requireReason: true,
                            onExecute: async (reason) => {
                              await runAction(
                                () =>
                                  moderationApi.updateReportStatus(
                                    reportDetail.id,
                                    'DISMISSED',
                                    reason,
                                  ),
                                'Report dismissed.',
                              );
                            },
                          },
                          reasonInput,
                        )
                      }
                    >
                      {t('moderator.dismiss')}
                    </Button>
                  )}
                  {hasPermission('reports.escalate') && (
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        openConfirm(
                          {
                            title: t('moderator.escalate'),
                            description: t('moderator.confirmActionDesc'),
                            confirmLabel: t('moderator.escalate'),
                            variant: 'danger',
                            requireReason: true,
                            onExecute: async (reason) => {
                              await runAction(
                                () => moderationApi.escalateReport(reportDetail.id, reason),
                                'Escalated to Admin.',
                              );
                            },
                          },
                          reasonInput,
                        )
                      }
                    >
                      {t('moderator.escalate')}
                    </Button>
                  )}
                </div>

                {hasPermission('reports.notes.create') && (
                  <FormField label={t('moderator.addNoteTitle')}>
                    <div className={styles.toolbar}>
                      <input
                        type="text"
                        className={`${styles.input} ${styles.fullWidthInput}`}
                        placeholder={t('moderator.notePlaceholder')}
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                      />
                      <Button
                        disabled={busy || !noteInput.trim()}
                        onClick={() =>
                          runAction(
                            () => moderationApi.addReportNote(reportDetail.id, noteInput),
                            'Internal note added.',
                          )
                        }
                      >
                        {t('moderator.saveNote')}
                      </Button>
                    </div>
                  </FormField>
                )}
              </div>
            </SectionCard>
          </div>
        </>
      ) : section === 'tracks' ? (
        <>
          <PageHeader
            overline={t('moderator.tracksOverline')}
            title={t('moderator.tracksTitle')}
            description={t('moderator.tracksSub')}
          />

          <SectionCard>
            <FilterBar>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={t('moderator.searchTracks')}
              />
              <SelectInput
                aria-label={t('moderator.colStatus')}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">{t('moderator.allStatuses')}</option>
                <option value="published">{t('moderator.statusLabels.PUBLISHED')}</option>
                <option value="hidden">{t('moderator.statusLabels.HIDDEN')}</option>
              </SelectInput>
            </FilterBar>

            {tracks.length === 0 ? (
              <EmptyState
                icon="Music"
                title={t('moderator.noTracksTitle')}
                description={t('moderator.noTracksDesc')}
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('moderator.colTrack')}</th>
                      <th>{t('moderator.colArtist')}</th>
                      <th>{t('moderator.colStatus')}</th>
                      <th>{t('moderator.colOpenReports')}</th>
                      <th>{t('moderator.colAction')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tracks.map((tr) => (
                      <tr key={tr.id}>
                        <td>
                          <div className={styles.rowMedia}>
                            <img
                              src={getCoverUrl(tr.coverUrl || undefined)}
                              alt={tr.title}
                              className={styles.thumb}
                            />
                            <span className={styles.cellPrimary}>{tr.title}</span>
                          </div>
                        </td>
                        <td className={styles.cellSecondary}>{tr.artistName}</td>
                        <td>
                          <StatusBadge status={tr.status} />
                        </td>
                        <td className={styles.cellMono}>{tr.openReportsCount}</td>
                        <td>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => navigate(`/moderator/tracks/${tr.id}`)}
                          >
                            {t('moderator.inspect')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <PaginationBar
                  page={page}
                  pageSize={15}
                  total={tracksTotal}
                  onPageChange={setPage}
                />
              </div>
            )}
          </SectionCard>
        </>
      ) : section === 'track-detail' && trackDetail ? (
        <>
          <PageHeader
            overline={t('moderator.trackDetailOverline')}
            title={trackDetail.track.title}
            description={
              <div className={styles.pageSubMeta}>
                <span>
                  {t('moderator.colArtist')}: <strong>{trackDetail.track.artist?.name}</strong>
                </span>
                <span>·</span>
                <span>{t('moderator.colStatus')}:</span>
                <StatusBadge status={trackDetail.track.status} />
              </div>
            }
            actions={
              <Link to="/moderator/tracks" className={styles.btn}>
                {t('moderator.backToTracks')}
              </Link>
            }
          />

          <div className={styles.twoCol}>
            <SectionCard title={t('moderator.colTrack')}>
              <div className={styles.stackMd}>
                <div className={styles.rowMedia}>
                  <img
                    src={getCoverUrl(trackDetail.track.coverUrl || undefined)}
                    alt={trackDetail.track.title}
                    className={`${styles.thumb} ${styles.thumbLg}`}
                  />
                  <div>
                    <h2 className={styles.cardTitle}>{trackDetail.track.title}</h2>
                    <p className={styles.pageSub}>
                      {t('moderator.colGenre')}: {trackDetail.track.genre || '—'} ·{' '}
                      {trackDetail.track.duration}s
                    </p>
                  </div>
                </div>
                <audio
                  controls
                  src={getAudioUrl(trackDetail.track.audioUrl)}
                  className={styles.audioPlayer}
                />
              </div>
            </SectionCard>

            <SectionCard title={t('moderator.reviewDecisionTitle')}>
              <div className={styles.stackMd}>
                <FormField label={t('moderator.colReason')}>
                  <textarea
                    className={styles.textarea}
                    placeholder={t('moderator.trackReasonPlaceholder')}
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                  />
                </FormField>

                <div className={styles.toolbar}>
                  {hasPermission('tracks.approve') && (
                    <Button
                      variant="success"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          () =>
                            moderationApi.reviewTrack(trackDetail.track.id, 'approve', reasonInput),
                          'Track approved.',
                        )
                      }
                    >
                      {t('moderator.approve')}
                    </Button>
                  )}
                  {hasPermission('tracks.request_changes') && (
                    <Button
                      variant="warn"
                      disabled={busy}
                      onClick={() =>
                        openConfirm(
                          {
                            title: t('moderator.requestChanges'),
                            description: t('moderator.confirmActionDesc'),
                            confirmLabel: t('moderator.requestChanges'),
                            variant: 'warn',
                            requireReason: true,
                            onExecute: async (reason) => {
                              await runAction(
                                () =>
                                  moderationApi.reviewTrack(
                                    trackDetail.track.id,
                                    'request_changes',
                                    reason,
                                  ),
                                'Metadata changes requested.',
                              );
                            },
                          },
                          reasonInput,
                        )
                      }
                    >
                      {t('moderator.requestChanges')}
                    </Button>
                  )}
                  {hasPermission('tracks.reject') && (
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        openConfirm(
                          {
                            title: t('moderator.reject'),
                            description: t('moderator.confirmActionDesc'),
                            confirmLabel: t('moderator.reject'),
                            variant: 'danger',
                            requireReason: true,
                            onExecute: async (reason) => {
                              await runAction(
                                () =>
                                  moderationApi.reviewTrack(trackDetail.track.id, 'reject', reason),
                                'Track rejected.',
                              );
                            },
                          },
                          reasonInput,
                        )
                      }
                    >
                      {t('moderator.reject')}
                    </Button>
                  )}
                  {hasPermission('tracks.disable') && (
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        openConfirm(
                          {
                            title: t('moderator.disable'),
                            description: t('moderator.confirmActionDesc'),
                            confirmLabel: t('moderator.disable'),
                            variant: 'danger',
                            requireReason: true,
                            onExecute: async (reason) => {
                              await runAction(
                                () =>
                                  moderationApi.reviewTrack(trackDetail.track.id, 'disable', reason),
                                'Track temporarily disabled.',
                              );
                            },
                          },
                          reasonInput,
                        )
                      }
                    >
                      {t('moderator.disable')}
                    </Button>
                  )}
                  {hasPermission('tracks.restore') && (
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          () =>
                            moderationApi.reviewTrack(trackDetail.track.id, 'restore', reasonInput),
                          'Track restored.',
                        )
                      }
                    >
                      {t('moderator.restore')}
                    </Button>
                  )}
                </div>
              </div>
            </SectionCard>
          </div>
        </>
      ) : section === 'playlists' ? (
        <>
          <PageHeader
            overline={t('moderator.playlistsOverline')}
            title={t('moderator.playlistsTitle')}
            description={t('moderator.playlistsSub')}
          />

          <SectionCard>
            <FilterBar>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={t('moderator.searchPlaylists')}
              />
            </FilterBar>

            {playlists.length === 0 ? (
              <EmptyState
                icon="Playlist"
                title={t('moderator.noPlaylistsTitle')}
                description={t('moderator.noPlaylistsDesc')}
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('moderator.colPlaylist')}</th>
                      <th>{t('moderator.colOwner')}</th>
                      <th>{t('moderator.colStatus')}</th>
                      <th>{t('moderator.colAction')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {playlists.map((pl) => (
                      <tr key={pl.id}>
                        <td className={styles.cellPrimary}>{pl.name}</td>
                        <td className={styles.cellSecondary}>{pl.ownerUsername}</td>
                        <td>
                          <StatusBadge status={pl.status} />
                        </td>
                        <td>
                          <div className={styles.toolbar}>
                            {hasPermission('playlists.hide') && pl.status !== 'hidden' && (
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  openConfirm({
                                    title: `${t('moderator.hide')} — ${pl.name}`,
                                    description: t('moderator.confirmActionDesc'),
                                    confirmLabel: t('moderator.hide'),
                                    variant: 'danger',
                                    requireReason: true,
                                    reasonPlaceholder: t('moderator.playlistHideReason'),
                                    onExecute: async (reason) => {
                                      await runAction(
                                        () => moderationApi.moderatePlaylist(pl.id, 'hide', reason),
                                        'Playlist hidden.',
                                      );
                                    },
                                  })
                                }
                              >
                                {t('moderator.hide')}
                              </Button>
                            )}
                            {hasPermission('playlists.restore') && pl.status === 'hidden' && (
                              <Button
                                variant="success"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  runAction(
                                    () => moderationApi.moderatePlaylist(pl.id, 'restore', ''),
                                    'Playlist restored.',
                                  )
                                }
                              >
                                {t('moderator.restore')}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <PaginationBar
                  page={page}
                  pageSize={15}
                  total={playlistsTotal}
                  onPageChange={setPage}
                />
              </div>
            )}
          </SectionCard>
        </>
      ) : section === 'artist-verification' ? (
        <>
          <PageHeader
            overline={t('moderator.artistVerifOverline')}
            title={t('moderator.artistVerifTitle')}
            description={t('moderator.artistVerifSub')}
          />

          <SectionCard>
            <FilterBar>
              <SelectInput
                aria-label={t('moderator.colStatus')}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">{t('moderator.allStatuses')}</option>
                <option value="pending">{t('moderator.statusLabels.PENDING')}</option>
                <option value="approved">{t('moderator.statusLabels.APPROVED')}</option>
                <option value="rejected">{t('moderator.statusLabels.REJECTED')}</option>
              </SelectInput>
            </FilterBar>

            {applications.length === 0 ? (
              <EmptyState
                icon="Mic"
                title={t('moderator.noApplicationsTitle')}
                description={t('moderator.noApplicationsDesc')}
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('moderator.colStageName')}</th>
                      <th>{t('moderator.colApplicant')}</th>
                      <th>{t('moderator.colGenre')}</th>
                      <th>{t('moderator.colStatus')}</th>
                      <th>{t('moderator.colAction')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {applications.map((app) => (
                      <tr key={app.id}>
                        <td className={styles.cellPrimary}>{app.stageName}</td>
                        <td className={styles.cellSecondary}>{app.applicantUsername}</td>
                        <td className={styles.cellSecondary}>{app.genre || '—'}</td>
                        <td>
                          <StatusBadge status={app.status} />
                        </td>
                        <td>
                          <div className={styles.toolbar}>
                            {app.status === 'pending' &&
                              hasPermission('artists.verification.approve') && (
                                <Button
                                  variant="success"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    openConfirm({
                                      title: `${t('moderator.approve')} — ${app.stageName}`,
                                      description: t('moderator.confirmActionDesc'),
                                      confirmLabel: t('moderator.approve'),
                                      variant: 'success',
                                      requireReason: false,
                                      reasonPlaceholder: t('moderator.reviewNotesPlaceholder'),
                                      onExecute: async (reason) => {
                                        await runAction(
                                          () =>
                                            moderationApi.reviewArtistApplication(
                                              app.id,
                                              'approve',
                                              reason,
                                            ),
                                          'Artist application approved.',
                                        );
                                      },
                                    })
                                  }
                                >
                                  {t('moderator.approve')}
                                </Button>
                              )}
                            {app.status === 'pending' &&
                              hasPermission('artists.verification.reject') && (
                                <Button
                                  variant="danger"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    openConfirm({
                                      title: `${t('moderator.reject')} — ${app.stageName}`,
                                      description: t('moderator.confirmActionDesc'),
                                      confirmLabel: t('moderator.reject'),
                                      variant: 'danger',
                                      requireReason: true,
                                      reasonPlaceholder: t('moderator.reviewNotesPlaceholder'),
                                      onExecute: async (reason) => {
                                        await runAction(
                                          () =>
                                            moderationApi.reviewArtistApplication(
                                              app.id,
                                              'reject',
                                              reason,
                                            ),
                                          'Artist application rejected.',
                                        );
                                      },
                                    })
                                  }
                                >
                                  {t('moderator.reject')}
                                </Button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </>
      ) : section === 'users' || section === 'suspended' ? (
        <>
          <PageHeader
            overline={t('moderator.userSafetyOverline')}
            title={
              section === 'suspended'
                ? t('moderator.suspendedTitle')
                : t('moderator.userSafetyTitle')
            }
            description={t('moderator.userSafetySub')}
          />

          <SectionCard>
            <FilterBar>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={t('moderator.searchUsers')}
              />
            </FilterBar>

            {users.length === 0 ? (
              <EmptyState
                icon="Users"
                title={t('moderator.noUsersTitle')}
                description={t('moderator.noUsersDesc')}
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('moderator.colUser')}</th>
                      <th>{t('moderator.colRole')}</th>
                      <th>{t('moderator.colStatus')}</th>
                      <th>{t('moderator.colViolations')}</th>
                      <th>{t('moderator.colAction')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => {
                      const isProtectedRole = ['admin', 'moderator'].includes(u.role);
                      return (
                        <tr key={u.id}>
                          <td>
                            <div className={styles.cellPrimary}>{u.username}</div>
                            <div className={styles.cellSecondary}>
                              {u.isVerified ? t('moderator.verified') : t('moderator.unverified')}
                            </div>
                          </td>
                          <td>
                            <StatusBadge status={u.role} label={u.role} tone="neutral" />
                          </td>
                          <td>
                            <StatusBadge status={u.isSuspended ? 'SUSPENDED' : 'ACTIVE'} />
                          </td>
                          <td className={styles.cellMono}>{u.violationsCount}</td>
                          <td>
                            <div className={styles.toolbar}>
                              {hasPermission('users.violations.read') && (
                                <Button
                                  size="sm"
                                  onClick={async () => {
                                    const v = await moderationApi.getUserViolations(u.id);
                                    setViolationsView(v);
                                  }}
                                >
                                  {t('moderator.violations')}
                                </Button>
                              )}
                              {!isProtectedRole && hasPermission('users.warn') && (
                                <Button
                                  variant="warn"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    openConfirm({
                                      title: `${t('moderator.warn')} — ${u.username}`,
                                      description: t('moderator.confirmActionDesc'),
                                      confirmLabel: t('moderator.warn'),
                                      variant: 'warn',
                                      requireReason: true,
                                      reasonPlaceholder: t('moderator.userReasonPlaceholder'),
                                      onExecute: async (reason) => {
                                        await runAction(
                                          () => moderationApi.warnUser(u.id, reason),
                                          `Issued warning to ${u.username}.`,
                                        );
                                      },
                                    })
                                  }
                                >
                                  {t('moderator.warn')}
                                </Button>
                              )}
                              {!isProtectedRole &&
                                !u.isSuspended &&
                                hasPermission('users.suspend') && (
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() =>
                                      openConfirm({
                                        title: `${t('moderator.suspend')} — ${u.username}`,
                                        description: t('moderator.confirmActionDesc'),
                                        confirmLabel: t('moderator.suspend'),
                                        variant: 'danger',
                                        requireReason: true,
                                        reasonPlaceholder: t('moderator.userReasonPlaceholder'),
                                        onExecute: async (reason) => {
                                          await runAction(
                                            () => moderationApi.suspendUser(u.id, reason),
                                            `Suspended ${u.username}.`,
                                          );
                                        },
                                      })
                                    }
                                  >
                                    {t('moderator.suspend')}
                                  </Button>
                                )}
                              {!isProtectedRole &&
                                u.isSuspended &&
                                hasPermission('users.restore') && (
                                  <Button
                                    variant="success"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() =>
                                      runAction(
                                        () => moderationApi.restoreUser(u.id, ''),
                                        `Restored ${u.username}.`,
                                      )
                                    }
                                  >
                                    {t('moderator.restore')}
                                  </Button>
                                )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <PaginationBar
                  page={page}
                  pageSize={15}
                  total={usersTotal}
                  onPageChange={setPage}
                />
              </div>
            )}
          </SectionCard>

          {violationsView && (
            <SectionCard
              title={t('moderator.violationHistoryTitle', {
                username: violationsView.user?.username || '',
              })}
              action={
                <Button size="sm" onClick={() => setViolationsView(null)}>
                  {t('moderator.close')}
                </Button>
              }
            >
              {violationsView.violations.length === 0 ? (
                <EmptyState
                  icon="Check"
                  title={t('moderator.noViolations')}
                  description={t('moderator.userSafetySub')}
                />
              ) : (
                <ul className={styles.violationList}>
                  {violationsView.violations.map((v) => (
                    <li key={v.id}>
                      <strong>{v.actionType.toUpperCase()}</strong>: {v.reason} —{' '}
                      <span className={styles.cellMono}>
                        {v.actorUsername} ({new Date(v.createdAt).toLocaleString()})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          )}
        </>
      ) : section === 'history' ? (
        <>
          <PageHeader
            overline={t('moderator.historyOverline')}
            title={t('moderator.historyTitle')}
            description={t('moderator.historySub')}
          />

          <SectionCard>
            {historyItems.length === 0 ? (
              <EmptyState
                icon="Library"
                title={t('moderator.noHistoryTitle')}
                description={t('moderator.noHistoryDesc')}
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('moderator.colAction')}</th>
                      <th>{t('moderator.colTarget')}</th>
                      <th>{t('moderator.colReason')}</th>
                      <th>{t('moderator.colTimestamp')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyItems.map((h) => (
                      <tr key={h.id}>
                        <td>
                          <StatusBadge status={h.action} label={h.action} tone="info" />
                        </td>
                        <td>
                          <span className={styles.cellPrimary}>{h.targetType}</span>{' '}
                          <span className={styles.cellMono}>
                            ({String(h.targetId || '').slice(0, 8)})
                          </span>
                        </td>
                        <td className={styles.cellSecondary}>{h.detailsJson?.reason || '—'}</td>
                        <td className={styles.cellMono}>
                          {new Date(h.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <PaginationBar
                  page={page}
                  pageSize={20}
                  total={historyTotal}
                  onPageChange={setPage}
                />
              </div>
            )}
          </SectionCard>
        </>
      ) : section === 'analytics' && analytics ? (
        <>
          <PageHeader
            overline={t('moderator.historyOverline')}
            title={t('moderator.analyticsTitle')}
            description={t('moderator.analyticsSub')}
          />

          <div className={styles.twoCol}>
            <SectionCard title={t('moderator.reportsByStatus')}>
              <DonutChart
                slices={(analytics.byStatus || []).map((s: any) => ({
                  label: t(`moderator.statusLabels.${String(s.status).toUpperCase()}`, {
                    defaultValue: s.status,
                  }),
                  value: Number(s.count || 0),
                }))}
              />
            </SectionCard>
            <SectionCard title={t('moderator.reportsByCategory')}>
              <HorizontalRankBars
                items={(analytics.byCategory || []).map((c: any) => ({
                  id: c.category,
                  title: categoryLabel(c.category),
                  value: Number(c.count || 0),
                }))}
              />
            </SectionCard>
          </div>
        </>
      ) : null}

      <ConfirmationDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || ''}
        variant={confirmState?.variant || 'danger'}
        requireReason={confirmState?.requireReason}
        reasonValue={modalReason}
        reasonPlaceholder={confirmState?.reasonPlaceholder}
        onReasonChange={setModalReason}
        busy={busy}
        onCancel={() => {
          if (!busy) setConfirmState(null);
        }}
        onConfirm={handleConfirmExecute}
      />
    </PageContainer>
  );
};

export default ModeratorViews;
