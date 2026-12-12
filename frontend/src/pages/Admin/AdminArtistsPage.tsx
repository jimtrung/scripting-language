import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import { getCoverUrl } from '../../utils/urlUtil';
import { ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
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
