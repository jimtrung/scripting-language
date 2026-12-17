import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminApi, type AnalyticsRangeQuery } from '../../api/admin.api';
import { AdminDialog, ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { DateRangeFilter, HorizontalRankBars, formatDurationCompact } from './components/AdminCharts';
import { badgeClassForTone, getStatusBadgeTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 15;

type PerfTab =
  | 'mostStreamed'
  | 'leastStreamed'
  | 'mostLiked'
  | 'mostSkipped'
  | 'highestCompletion'
  | 'gainingPopularity'
  | 'losingPopularity';

const AdminMusicPage = () => {
  const { t, i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const locale = isVi ? 'vi-VN' : 'en-US';
  const { notify } = useAdminToast();
  const [rangeQuery, setRangeQuery] = useState<AnalyticsRangeQuery>({ range: '30d' });
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('total_streams');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [perfTab, setPerfTab] = useState<PerfTab>('mostStreamed');
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [editTarget, setEditTarget] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ title: '', genre: '', status: 'published', isPremiumOnly: false });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const statusLabel = (raw?: string) => {
    const k = String(raw || 'published').toLowerCase();
    if (isVi) {
      if (k === 'published') return 'Đã phát hành';
      if (k === 'hidden') return 'Đã ẩn';
      if (k === 'removed') return 'Đã gỡ';
    } else {
      if (k === 'published') return 'Published';
      if (k === 'hidden') return 'Hidden';
      if (k === 'removed') return 'Removed';
    }
    return raw || '';
  };

  const formatGenre = (genre?: string) =>
    !genre || genre === 'Uncategorized'
      ? isVi
        ? 'Chưa phân loại'
        : 'Uncategorized'
      : genre;

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getTracksAnalytics({
        ...rangeQuery,
        page,
        limit: PAGE_SIZE,
        search: search.trim() || undefined,
        status: statusFilter,
        sortBy,
        sortDir,
      });
      setData(res);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          (isVi ? 'Không thể tải thống kê bài hát' : 'Failed to load track analytics'),
      );
    } finally {
      setLoading(false);
    }
  }, [rangeQuery, page, search, statusFilter, sortBy, sortDir, isVi]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await adminApi.deleteTrack(deleteTarget.id);
      notify(
        isVi
          ? `Đã xóa bài hát "${deleteTarget.title}"`
          : `Deleted track "${deleteTarget.title}"`,
        'success',
      );
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      notify(
        err?.response?.data?.message || (isVi ? 'Không thể xóa bài hát' : 'Failed to delete track'),
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editTarget) return;
    setBusy(true);
    try {
      await adminApi.updateTrackMetadata(editTarget.id, {
        title: editForm.title.trim() || undefined,
        genre: editForm.genre.trim() || undefined,
        status: editForm.status,
        isPremiumOnly: editForm.isPremiumOnly,
      });
      notify(
        isVi ? `Đã cập nhật "${editForm.title}"` : `Updated "${editForm.title}"`,
        'success',
      );
      setEditTarget(null);
      await load();
    } catch (err: any) {
      notify(
        err?.response?.data?.message || (isVi ? 'Không thể cập nhật bài hát' : 'Failed to update track'),
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 };
  const perfList = (data?.performance?.[perfTab] || []).map((r: any) => ({
    id: r.id,
    title: r.title,
    subtitle: r.artistName,
    value:
      perfTab === 'mostLiked'
        ? Number(r.likeCount || 0)
        : perfTab === 'mostSkipped'
          ? Number(r.skipRate || 0)
          : perfTab === 'highestCompletion'
            ? Number(r.completionRate || 0)
            : perfTab === 'gainingPopularity' || perfTab === 'losingPopularity'
              ? Math.abs(Number(r.streamDelta || 0))
              : Number(r.totalStreams || 0),
  }));

  const perfTabs: Array<[PerfTab, string]> = isVi
    ? [
        ['mostStreamed', 'Nghe nhiều nhất'],
        ['leastStreamed', 'Nghe ít nhất'],
        ['mostLiked', 'Yêu thích nhất'],
        ['mostSkipped', 'Bỏ qua nhiều nhất'],
        ['highestCompletion', 'Hoàn thành cao nhất'],
        ['gainingPopularity', 'Đang tăng mạnh'],
        ['losingPopularity', 'Đang giảm'],
      ]
    : [
        ['mostStreamed', 'Most Streamed'],
        ['leastStreamed', 'Least Streamed'],
        ['mostLiked', 'Most Liked'],
        ['mostSkipped', 'Most Skipped'],
        ['highestCompletion', 'Top Completion'],
        ['gainingPopularity', 'Trending Up'],
        ['losingPopularity', 'Trending Down'],
      ];

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>
            {isVi ? 'THỐNG KÊ BÀI HÁT & KHO NHẠC' : 'TRACK ANALYTICS & CATALOG'}
          </span>
          <h2 className={styles.pageTitle}>{t('common.manageMusic')}</h2>
          <p className={styles.pageSub}>
            {isVi
              ? 'Theo dõi lượt phát, tỷ lệ nghe hết/bỏ qua, lượt thích, lượt thêm vào danh sách phát và quản lý thông tin bài hát.'
              : 'Inspect track streams, completion/skip rates, likes, playlist adds, and moderate metadata.'}
          </p>
        </div>
        <div className={styles.toolbar}>
          <DateRangeFilter value={rangeQuery} onChange={(q) => { setRangeQuery(q); setPage(1); }} />
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {isVi ? 'Làm mới' : 'Refresh'}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {/* Performance Rankings */}
      {!loading && data?.performance && (
        <section className={styles.card} style={{ marginBottom: 16 }}>
          <div className={styles.cardHeader}>
            <h3 className={styles.cardTitle}>
              {isVi ? 'Bảng xếp hạng hiệu suất bài hát' : 'Track Performance Rankings'}
            </h3>
            <div className={styles.toolbar}>
              {perfTabs.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`${styles.btn} ${perfTab === key ? styles.btnPrimary : ''}`}
                  onClick={() => setPerfTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <HorizontalRankBars
            items={perfList}
            valueFormatter={(v) =>
              perfTab === 'mostSkipped' || perfTab === 'highestCompletion'
                ? `${v}%`
                : perfTab === 'mostLiked'
                  ? `${v.toLocaleString(locale)} ${isVi ? 'lượt thích' : 'likes'}`
                  : `${v.toLocaleString(locale)} ${isVi ? 'lượt phát' : 'streams'}`
            }
          />
        </section>
      )}

      {/* Filters */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.toolbar}>
            <input
              type="search"
              className={styles.input}
              placeholder={isVi ? 'Tìm tên bài hát, nghệ sĩ...' : 'Search title, artist...'}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <select
              className={styles.select}
              aria-label={isVi ? 'Lọc theo trạng thái' : 'Filter by status'}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">{isVi ? 'Tất cả trạng thái' : 'All Statuses'}</option>
              <option value="published">{isVi ? 'Đã phát hành' : 'Published'}</option>
              <option value="hidden">{isVi ? 'Đã ẩn' : 'Hidden'}</option>
              <option value="removed">{isVi ? 'Đã gỡ' : 'Removed'}</option>
            </select>
          </div>
          <span className={styles.monoCell}>
            {pagination.total.toLocaleString(locale)} {isVi ? 'bài hát' : 'tracks'}
          </span>
        </div>

        {loading ? (
          <AdminLoadingSkeleton rows={6} />
        ) : items.length === 0 ? (
          <AdminEmptyState
            title={isVi ? 'Không tìm thấy bài hát nào' : 'No tracks found'}
            description={isVi ? 'Hãy thử thay đổi từ khóa hoặc bộ lọc.' : 'Adjust your search or filter criteria.'}
          />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th onClick={() => toggleSort('title')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Bài hát' : 'Track'}
                    </th>
                    <th>{isVi ? 'Thể loại' : 'Genre'}</th>
                    <th onClick={() => toggleSort('total_streams')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Lượt phát' : 'Streams'}
                    </th>
                    <th onClick={() => toggleSort('unique_listeners')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Người nghe' : 'Listeners'}
                    </th>
                    <th onClick={() => toggleSort('duration')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Thời gian nghe' : 'Listen Time'}
                    </th>
                    <th onClick={() => toggleSort('completion_rate')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Nghe hết %' : 'Complete %'}
                    </th>
                    <th onClick={() => toggleSort('skip_rate')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Bỏ qua %' : 'Skip %'}
                    </th>
                    <th onClick={() => toggleSort('likes')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Yêu thích' : 'Likes'}
                    </th>
                    <th onClick={() => toggleSort('playlists')} style={{ cursor: 'pointer' }}>
                      {isVi ? 'Danh sách phát' : 'Playlists'}
                    </th>
                    <th>{isVi ? 'Trạng thái' : 'Status'}</th>
                    <th>{isVi ? 'Thao tác' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((tr: any) => (
                    <tr key={tr.id}>
                      <td>
                        <Link
                          to={`/admin/tracks/${encodeURIComponent(tr.id)}`}
                          style={{ color: 'var(--accent-primary)', fontWeight: 600, textDecoration: 'none' }}
                        >
                          {tr.title}
                        </Link>
                        <div className={styles.monoCell}>
                          {tr.artistName}
                        </div>
                      </td>
                      <td>{formatGenre(tr.genre)}</td>
                      <td className={styles.monoCell}>{Number(tr.totalStreams || 0).toLocaleString(locale)}</td>
                      <td className={styles.monoCell}>{Number(tr.uniqueListeners || 0).toLocaleString(locale)}</td>
                      <td className={styles.monoCell}>{formatDurationCompact(tr.totalListenDuration, i18n.language)}</td>
                      <td className={styles.monoCell}>{tr.completionRate}%</td>
                      <td className={styles.monoCell}>{tr.skipRate}%</td>
                      <td className={styles.monoCell}>{tr.likeCount}</td>
                      <td className={styles.monoCell}>{tr.playlistAdditions}</td>
                      <td>
                        <span className={badgeClassForTone(styles, getStatusBadgeTone(tr.status))}>
                          {statusLabel(tr.status)}
                        </span>
                      </td>
                      <td>
                        <div className={styles.toolbar}>
                          <button
                            type="button"
                            className={styles.btn}
                            onClick={() => {
                              setEditTarget(tr);
                              setEditForm({
                                title: tr.title || '',
                                genre: tr.genre === 'Uncategorized' ? '' : tr.genre || '',
                                status: tr.status || 'published',
                                isPremiumOnly: Boolean(tr.isPremiumOnly),
                              });
                            }}
                          >
                            {isVi ? 'Sửa' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            onClick={() => setDeleteTarget(tr)}
                          >
                            {isVi ? 'Xóa' : 'Delete'}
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

      {editTarget && (
        <AdminDialog
          open
          title={isVi ? `Chỉnh sửa bài hát: ${editTarget.title}` : `Edit Track: ${editTarget.title}`}
          description={isVi ? 'Cập nhật thông tin bài hát hoặc trạng thái phát hành.' : 'Update track metadata or publication status.'}
          onClose={() => setEditTarget(null)}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
            <input
              className={styles.input}
              placeholder={isVi ? 'Tiêu đề bài hát' : 'Title'}
              value={editForm.title}
              onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))}
            />
            <input
              className={styles.input}
              placeholder={isVi ? 'Thể loại' : 'Genre'}
              value={editForm.genre}
              onChange={(e) => setEditForm((f) => ({ ...f, genre: e.target.value }))}
            />
            <select
              className={styles.select}
              value={editForm.status}
              onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
            >
              <option value="published">{isVi ? 'Đã phát hành' : 'Published'}</option>
              <option value="hidden">{isVi ? 'Đã ẩn' : 'Hidden'}</option>
              <option value="removed">{isVi ? 'Đã gỡ' : 'Removed'}</option>
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={editForm.isPremiumOnly}
                onChange={(e) => setEditForm((f) => ({ ...f, isPremiumOnly: e.target.checked }))}
              />
              {isVi ? 'Bài hát độc quyền cho Premium' : 'Premium exclusive track'}
            </label>
            <div className={styles.toolbar} style={{ justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="button" className={styles.btn} onClick={() => setEditTarget(null)} disabled={busy}>
                {isVi ? 'Hủy' : 'Cancel'}
              </button>
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={handleSaveEdit} disabled={busy}>
                {busy ? (isVi ? 'Đang lưu...' : 'Saving...') : (isVi ? 'Lưu thay đổi' : 'Save Changes')}
              </button>
            </div>
          </div>
        </AdminDialog>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open
          title={isVi ? 'Xóa bài hát' : 'Delete Track'}
          description={
            isVi
              ? `Xóa vĩnh viễn "${deleteTarget.title}"? Hành động này sẽ được ghi vào nhật ký kiểm tra và không thể hoàn tác.`
              : `Permanently remove "${deleteTarget.title}"? This action is audited and cannot be undone.`
          }
          confirmLabel={busy ? (isVi ? 'Đang xóa...' : 'Deleting...') : (isVi ? 'Xóa' : 'Delete')}
          danger
          busy={busy}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleDelete}
        />
      )}
    </div>
  );
};

export default AdminMusicPage;
