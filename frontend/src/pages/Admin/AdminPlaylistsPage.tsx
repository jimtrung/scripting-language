import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { DateRangeFilter, HorizontalRankBars, formatDurationCompact } from './components/AdminCharts';
import { badgeClassForTone, getStatusBadgeTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 15;

const AdminPlaylistsPage = () => {
  const { t, i18n } = useTranslation();
  const { notify } = useAdminToast();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [visibility, setVisibility] = useState('all');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [removeTarget, setRemoveTarget] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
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

  const displayPlaylistName = (pl: any) =>
    pl?.name === '[Private Playlist]'
      ? t('admin.playlists.privatePlaylistName')
      : pl?.name;

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getPlaylistsAnalytics({
        ...rangeQuery,
        page,
        limit: PAGE_SIZE,
        search: search.trim() || undefined,
        visibility,
        status,
      });
      setData(res);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.playlists.loadError'));
    } finally {
      setLoading(false);
    }
  }, [rangeQuery, page, search, visibility, status, t]);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleStatus = async (pl: any, nextStatus: string) => {
    try {
      await adminApi.updatePlaylistAdmin(pl.id, { status: nextStatus });
      notify(
        t('admin.playlists.updateSuccess', { status: statusLabel(nextStatus) }),
        'success',
      );
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.playlists.updateError'), 'error');
    }
  };

  const handleRemove = async () => {
    if (!removeTarget) return;
    setBusy(true);
    try {
      await adminApi.deletePlaylistAdmin(removeTarget.id);
      notify(t('admin.playlists.removeSuccess'), 'success');
      setRemoveTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.playlists.removeError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 };
  const locale = i18n.language?.startsWith('vi') ? 'vi-VN' : 'en-US';

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.playlists.overline')}</span>
          <h2 className={styles.pageTitle}>{t('admin.playlists.title')}</h2>
          <p className={styles.pageSub}>{t('admin.playlists.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={(q) => { setRangeQuery(q); setPage(1); }} />
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {t('admin.playlists.refresh')}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {!loading && (data?.topCreators || []).length > 0 && (
        <section className={styles.card} style={{ marginBottom: 16 }}>
          <div className={styles.cardHeader}>
            <h3 className={styles.cardTitle}>{t('admin.playlists.topCreators')}</h3>
          </div>
          <HorizontalRankBars
            items={(data.topCreators || []).map((c: any) => ({
              id: c.id,
              title: c.username,
              subtitle: t('admin.playlists.publicCount', { count: Number(c.publicCount || 0) }),
              value: Number(c.playlistCount || 0),
            }))}
            color="var(--chart-6)"
            valueFormatter={(v) => t('admin.playlists.playlistCount', { count: v })}
          />
        </section>
      )}

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.toolbar}>
            <input
              type="search"
              className={styles.input}
              placeholder={t('admin.playlists.searchPlaceholder')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <select
              className={styles.select}
              aria-label={t('admin.playlists.visibilityFilter')}
              value={visibility}
              onChange={(e) => {
                setVisibility(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">{t('admin.playlists.allVisibility')}</option>
              <option value="public">{t('admin.playlists.public')}</option>
              <option value="private">{t('admin.playlists.private')}</option>
            </select>
            <select
              className={styles.select}
              aria-label={t('admin.playlists.statusFilter')}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">{t('admin.playlists.allStatuses')}</option>
              <option value="active">{t('admin.playlists.statusActive')}</option>
              <option value="reported">{t('admin.playlists.statusReported')}</option>
              <option value="hidden">{t('admin.playlists.statusHidden')}</option>
              <option value="removed">{t('admin.playlists.statusRemoved')}</option>
            </select>
          </div>
          <span className={styles.monoCell}>
            {t('admin.playlists.totalCount', {
              count: pagination.total.toLocaleString(locale),
            })}
          </span>
        </div>

        {loading ? (
          <AdminLoadingSkeleton rows={6} />
        ) : items.length === 0 ? (
          <AdminEmptyState
            title={t('admin.playlists.emptyTitle')}
            description={t('admin.playlists.emptyDesc')}
          />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t('admin.playlists.colPlaylist')}</th>
                    <th>{t('admin.playlists.colCreator')}</th>
                    <th>{t('admin.playlists.colVisibility')}</th>
                    <th>{t('admin.playlists.colTracks')}</th>
                    <th>{t('admin.playlists.colStreams')}</th>
                    <th>{t('admin.playlists.colListeners')}</th>
                    <th>{t('admin.playlists.colListenTime')}</th>
                    <th>{t('admin.playlists.colStatus')}</th>
                    <th>{t('admin.playlists.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((pl: any) => (
                    <tr key={pl.id}>
                      <td>
                        <Link
                          to={`/admin/playlists/${encodeURIComponent(pl.id)}`}
                          style={{ color: 'var(--accent-primary)', fontWeight: 600, textDecoration: 'none' }}
                        >
                          {displayPlaylistName(pl)}
                        </Link>
                      </td>
                      <td>{pl.creatorUsername}</td>
                      <td>
                        <span className={`${styles.badge} ${pl.isPublic ? styles.badgeAccent : ''}`}>
                          {pl.isPublic ? t('admin.playlists.public') : t('admin.playlists.private')}
                        </span>
                      </td>
                      <td className={styles.monoCell}>{pl.trackCount}</td>
                      <td className={styles.monoCell}>{Number(pl.totalStreams || 0).toLocaleString(locale)}</td>
                      <td className={styles.monoCell}>{Number(pl.uniqueListeners || 0).toLocaleString(locale)}</td>
                      <td className={styles.monoCell}>
                        {formatDurationCompact(pl.totalListenDuration, i18n.language)}
                      </td>
                      <td>
                        <span className={badgeClassForTone(styles, getStatusBadgeTone(pl.status))}>
                          {statusLabel(pl.status)}
                        </span>
                      </td>
                      <td>
                        <div className={styles.toolbar}>
                          {pl.status !== 'hidden' ? (
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={() => handleToggleStatus(pl, 'hidden')}
                            >
                              {t('admin.playlists.actionHide')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={() => handleToggleStatus(pl, 'active')}
                            >
                              {t('admin.playlists.actionRestore')}
                            </button>
                          )}
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            onClick={() => setRemoveTarget(pl)}
                          >
                            {t('admin.playlists.actionRemove')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <AdminPagination
              page={pagination.page}
              pageSize={pagination.limit}
              total={pagination.total}
              onPageChange={setPage}
            />
          </>
        )}
      </section>

      {removeTarget && (
        <ConfirmDialog
          open
          title={t('admin.playlists.removeTitle')}
          description={t('admin.playlists.removeConfirm', {
            name: displayPlaylistName(removeTarget),
          })}
          confirmLabel={busy ? t('admin.playlists.removing') : t('admin.playlists.actionRemove')}
          danger
          busy={busy}
          onCancel={() => setRemoveTarget(null)}
          onConfirm={handleRemove}
        />
      )}
    </div>
  );
};

export default AdminPlaylistsPage;
