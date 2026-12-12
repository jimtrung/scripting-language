import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icons/Icons';
import { adminApi } from '../../api/admin.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 10;

const AdminMusicPage = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [tracks, setTracks] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [accessFilter, setAccessFilter] = useState('all');
  const [sort, setSort] = useState<{ key: 'title' | 'artist' | 'duration'; dir: 'asc' | 'desc' } | null>(null);
  const [page, setPage] = useState(1);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await adminApi.getTracks();
      setTracks(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.music.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [search, accessFilter]);

  const toggleSort = (key: 'title' | 'artist' | 'duration') => {
    setSort((prev) =>
      prev?.key === key && prev.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' },
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tracks
      .map((tr) => ({
        ...tr,
        artistDisplay: tr.artistName || tr.artist_name || tr.artist?.name || 'Unknown',
        durationNum: Number(tr.duration || 0),
        isPrem: Boolean(tr.isPremiumOnly ?? tr.is_premium_only),
      }))
      .filter((tr) => {
        const matchesQ =
          !q ||
          (tr.title || '').toLowerCase().includes(q) ||
          tr.artistDisplay.toLowerCase().includes(q);
        const matchesAccess =
          accessFilter === 'all' ||
          (accessFilter === 'premium' ? tr.isPrem : !tr.isPrem);
        return matchesQ && matchesAccess;
      });

    if (!sort) return list;
    return [...list].sort((a, b) => {
      if (sort.key === 'duration') {
        return sort.dir === 'asc' ? a.durationNum - b.durationNum : b.durationNum - a.durationNum;
      }
      const av = (sort.key === 'artist' ? a.artistDisplay : a.title || '').toLowerCase();
      const bv = (sort.key === 'artist' ? b.artistDisplay : b.title || '').toLowerCase();
      if (av < bv) return sort.dir === 'asc' ? -1 : 1;
      if (av > bv) return sort.dir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [tracks, search, accessFilter, sort]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page],
  );

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await adminApi.deleteTrack(deleteTarget.id);
      notify(t('admin.music.deleteSuccess', { title: deleteTarget.title }), 'success');
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.music.deleteError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.music.overline')}</span>
          <h2 className={styles.pageTitle}>{t('common.manageMusic')}</h2>
          <p className={styles.pageSub}>{t('admin.music.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label="Filter by access tier"
            value={accessFilter}
            onChange={(e) => setAccessFilter(e.target.value)}
          >
            <option value="all">{t('admin.common.allStatus')}</option>
            <option value="standard">{t('subscription.free')}</option>
            <option value="premium">Premium</option>
          </select>
          <input
            type="search"
            className={styles.input}
            aria-label="Search tracks"
            placeholder={t('admin.music.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <AdminEmptyState
          icon="Music"
          title={t('admin.music.emptyTitle')}
          description={t('admin.music.emptyDesc')}
          action={
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setSearch('');
                setAccessFilter('all');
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
                <th className={styles.thSortable} onClick={() => toggleSort('title')}>
                  {t('admin.music.colTrack')} {sort?.key === 'title' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('artist')}>
                  {t('admin.music.colArtist')} {sort?.key === 'artist' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('duration')}>
                  {t('admin.music.colDuration')} {sort?.key === 'duration' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th>{t('admin.music.colAccess')}</th>
                <th>{t('admin.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((tr) => {
                const cover = getCoverUrl(tr.coverUrl || tr.cover_url);
                return (
                  <tr key={tr.id}>
                    <td>
                      <div className={styles.rowMedia}>
                        <span className={styles.coverThumb}>
                          {cover && !imgErrors[tr.id] ? (
                            <img
                              src={cover}
                              alt={tr.title}
                              onError={() => setImgErrors((prev) => ({ ...prev, [tr.id]: true }))}
                            />
                          ) : (
                            <Icon name="Music" size={16} />
                          )}
                        </span>
                        <strong>{tr.title}</strong>
                      </div>
                    </td>
                    <td>{tr.artistDisplay}</td>
                    <td className={styles.monoCell}>
                      {Math.floor(tr.durationNum / 60)}:{String(tr.durationNum % 60).padStart(2, '0')}
                    </td>
                    <td>
                      <span className={`${styles.badge} ${tr.isPrem ? styles.badgeAccent : ''}`}>
                        {tr.isPrem ? t('admin.music.premiumOnly') : t('admin.music.standard')}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        onClick={() => setDeleteTarget(tr)}
                      >
                        {t('admin.common.delete')}
                      </button>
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
        title={t('admin.music.deleteTitle')}
        description={
          deleteTarget
            ? t('admin.music.deleteConfirm', { title: deleteTarget.title })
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

export default AdminMusicPage;
