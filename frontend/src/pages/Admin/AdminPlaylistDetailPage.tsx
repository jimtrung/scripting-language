import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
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
  const { t, i18n } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const statusLabel = (raw?: string) => {
    const key = String(raw || 'active').toLowerCase();
    if (key === 'active') return t('admin.playlists.statusActive');
    if (key === 'reported') return t('admin.playlists.statusReported');
    if (key === 'hidden') return t('admin.playlists.statusHidden');
    if (key === 'removed') return t('admin.playlists.statusRemoved');
    return raw || t('admin.playlists.statusActive');
  };

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getPlaylistDetailAnalytics(id, rangeQuery);
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.playlists.loadError'));
    } finally {
      setLoading(false);
    }
  }, [id, rangeQuery, t]);

  useEffect(() => {
    load();
  }, [load]);

  const pl = data?.playlist;
  const summary = data?.summary;
  const locale = i18n.language?.startsWith('vi') ? 'vi-VN' : 'en-US';
  const displayName =
    pl?.name === '[Private Playlist]'
      ? t('admin.playlists.privatePlaylistName')
      : pl?.name || t('admin.playlists.detailTitle');

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.playlists.detailOverline')}</span>
          <h2 className={styles.pageTitle}>{displayName}</h2>
          <p className={styles.pageSub}>
            {t('admin.playlists.creatorLabel')}: {pl?.creatorUsername || t('admin.playlists.unknownCreator')} ·{' '}
            {pl?.isPublic ? t('admin.playlists.public') : t('admin.playlists.private')} ·{' '}
            {t('admin.playlists.statusLabel')}: {statusLabel(pl?.status)}
          </p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={setRangeQuery} showGranularity />
          <Link to="/admin/playlists" className={styles.btn}>
            {t('admin.playlists.backToList')}
          </Link>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : data ? (
        <>
          <section className={chartStyles.kpiGrid}>
            <KpiCard label={t('admin.playlists.kpiStreams')} value={summary?.periodStreams ?? 0} />
            <KpiCard label={t('admin.playlists.kpiListeners')} value={summary?.uniqueListeners ?? 0} />
            <KpiCard
              label={t('admin.playlists.kpiListenTime')}
              value={formatDurationCompact(summary?.totalListenDuration ?? 0, i18n.language)}
            />
            <KpiCard label={t('admin.playlists.kpiTracks')} value={summary?.trackCount ?? 0} />
          </section>

          <section className={styles.card} style={{ marginBottom: 16 }}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>{t('admin.playlists.engagementOverTime')}</h3>
            </div>
            <LineAreaChart
              data={(data.engagementOverTime || []).map((r: any) => ({
                label: formatBucketLabel(r.bucket, i18n.language),
                value: Number(r.streams || 0),
              }))}
              color="var(--chart-6)"
            />
          </section>

          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>{t('admin.playlists.tracksPopularity')}</h3>
            </div>
            {data.privacyRestricted ? (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                {t('admin.playlists.privacyNotice')}
              </p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{t('admin.playlists.colTrack')}</th>
                      <th>{t('admin.playlists.colArtist')}</th>
                      <th>{t('admin.playlists.colPlaylistStreams')}</th>
                      <th>{t('admin.playlists.colTotalStreams')}</th>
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
                        <td className={styles.monoCell}>
                          {Number(tr.playlistStreams || 0).toLocaleString(locale)}
                        </td>
                        <td className={styles.monoCell}>
                          {Number(tr.totalStreams || 0).toLocaleString(locale)}
                        </td>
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
