import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import {
  HorizontalRankBars,
  KpiCard,
  LineAreaChart,
  formatBucketLabel,
  formatDurationCompact,
} from './components/AdminCharts';
import chartStyles from './components/AdminCharts.module.css';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 10;

const AdminArtistsPage = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [artists, setArtists] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState<{ key: 'name' | 'followers'; dir: 'asc' | 'desc' } | null>(null);
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [artistAnalytics, setArtistAnalytics] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await adminApi.getArtists();
      setArtists(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.artists.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [search, filter]);

  const toggleSort = (key: 'name' | 'followers') => {
    setSort((prev) =>
      prev?.key === key && prev.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' },
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = artists
      .map((a) => ({
        ...a,
        followersNum: Number(a.followersCount ?? a.followers_count ?? a.followers ?? 0),
      }))
      .filter((a) => {
        const verified = Boolean(a.isVerified ?? a.is_verified);
        const matchesQ = !q || (a.name || '').toLowerCase().includes(q);
        const matchesStatus = filter === 'all' || (filter === 'verified' ? verified : !verified);
        return matchesQ && matchesStatus;
      });

    if (!sort) return list;
    return [...list].sort((a, b) => {
      if (sort.key === 'followers') {
        return sort.dir === 'asc' ? a.followersNum - b.followersNum : b.followersNum - a.followersNum;
      }
      const av = (a.name || '').toLowerCase();
      const bv = (b.name || '').toLowerCase();
      if (av < bv) return sort.dir === 'asc' ? -1 : 1;
      if (av > bv) return sort.dir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [artists, search, filter, sort]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page],
  );

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await adminApi.deleteArtist(deleteTarget.id);
      notify(t('admin.artists.deleteSuccess', { name: deleteTarget.name }), 'success');
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.artists.deleteError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleInspectAnalytics = async (artistId: string) => {
    try {
      const detail = await adminApi.getArtistDetailAnalytics(artistId, { range: '30d' });
      setArtistAnalytics(detail);
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to load artist analytics', 'error');
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.artists.overline')}</span>
          <h2 className={styles.pageTitle}>{t('common.manageArtists')}</h2>
          <p className={styles.pageSub}>{t('admin.artists.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label="Filter by verification"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">{t('admin.common.allStatus')}</option>
            <option value="verified">{t('admin.common.verified')}</option>
            <option value="pending">{t('admin.common.unverified')}</option>
          </select>
          <input
            type="search"
            className={styles.input}
            aria-label="Search artists"
            placeholder={t('admin.artists.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {artistAnalytics && (
        <section className={styles.card} style={{ marginBottom: 16 }}>
          <div className={styles.cardHeader}>
            <div>
              <h3 className={styles.cardTitle}>{artistAnalytics.artist?.name} — Analytics</h3>
              <p className={styles.pageSub}>
                {artistAnalytics.artist?.genre} · {artistAnalytics.artist?.totalTracks} tracks ·{' '}
                {artistAnalytics.artist?.totalAlbums} albums · {artistAnalytics.artist?.followersCount} followers
              </p>
            </div>
            <button type="button" className={styles.btn} onClick={() => setArtistAnalytics(null)}>
              Close
            </button>
          </div>
          <div className={chartStyles.kpiGrid}>
            <KpiCard label="Lifetime Streams" value={artistAnalytics.summary?.lifetimeStreams ?? 0} />
            <KpiCard label="Unique Listeners (30d)" value={artistAnalytics.summary?.uniqueListeners ?? 0} />
            <KpiCard label="Listening Time (30d)" value={formatDurationCompact(artistAnalytics.summary?.totalListenDuration ?? 0)} />
            <KpiCard label="Likes" value={artistAnalytics.summary?.totalLikes ?? 0} sub={`${artistAnalytics.summary?.playlistAdditions ?? 0} playlist adds`} />
          </div>
          <div className={styles.twoColGrid}>
            <div>
              <p className={styles.pageSub} style={{ marginBottom: 8 }}>Monthly Listener Trends</p>
              <LineAreaChart
                data={(artistAnalytics.monthlyTrends || []).map((r: any) => ({
                  label: formatBucketLabel(r.month),
                  value: Number(r.monthlyListeners || 0),
                }))}
                height={150}
              />
            </div>
            <div>
              <p className={styles.pageSub} style={{ marginBottom: 8 }}>Top Tracks</p>
              <HorizontalRankBars
                items={(artistAnalytics.topTracks || []).slice(0, 5).map((tr: any) => ({
                  id: tr.id,
                  title: tr.title,
                  subtitle: `${tr.likeCount} likes`,
                  value: Number(tr.totalStreams || 0),
                }))}
                valueFormatter={(v) => `${v.toLocaleString()} streams`}
              />
            </div>
          </div>
        </section>
      )}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <AdminEmptyState
          icon="Mic"
          title={t('admin.artists.emptyTitle')}
          description={t('admin.artists.emptyDesc')}
          action={
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
            >
              {t('admin.common.clearFilters')}
            </button>
          }
        />
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.thSortable} onClick={() => toggleSort('name')}>
                  {t('admin.artists.colArtist')} {sort?.key === 'name' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('followers')}>
                  {t('admin.artists.colFollowers')} {sort?.key === 'followers' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th>{t('admin.artists.colStatus')}</th>
                <th>{t('admin.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((a) => {
                const verified = Boolean(a.isVerified ?? a.is_verified);
                const avatar = getCoverUrl(a.avatarUrl || a.avatar_url);
                return (
                  <tr key={a.id}>
                    <td>
                      <div className={styles.rowMedia}>
                        <span className={styles.avatar}>
                          {avatar ? (
                            <img
                              src={avatar}
                              alt={a.name}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            (a.name || '?').charAt(0).toUpperCase()
                          )}
                        </span>
                        <strong>{a.name}</strong>
                      </div>
                    </td>
                    <td className={styles.monoCell}>{a.followersNum.toLocaleString()}</td>
                    <td>
                      <span className={`${styles.badge} ${verified ? styles.badgeAccent : styles.badgeWarn}`}>
                        {verified ? t('admin.common.verified') : t('admin.common.pending')}
                      </span>
                    </td>
                    <td>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() => handleInspectAnalytics(a.id)}
                        >
                          Analytics
                        </button>
                        <Link
                          to={`/profile/${encodeURIComponent(a.username || a.name || a.id)}`}
                          className={styles.btn}
                        >
                          {t('admin.common.view')}
                        </Link>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnDanger}`}
                          onClick={() => setDeleteTarget(a)}
                        >
                          {t('admin.common.delete')}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <AdminPagination
            page={page}
            pageSize={PAGE_SIZE}
            total={filtered.length}
            onPageChange={setPage}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('admin.artists.deleteTitle')}
        description={
          deleteTarget
            ? t('admin.artists.deleteConfirm', { name: deleteTarget.name })
            : ''
        }
        confirmLabel={t('admin.common.delete')}
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
};

export default AdminArtistsPage;
