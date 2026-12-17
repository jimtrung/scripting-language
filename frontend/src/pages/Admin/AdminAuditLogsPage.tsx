import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import {
  badgeClassForTone,
  getAuditActionBadgeTone,
  getRoleBadgeTone,
  getTargetTypeBadgeTone,
} from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 20;

const AdminAuditLogsPage = () => {
  const { i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const locale = isVi ? 'vi-VN' : 'en-US';
  const [data, setData] = useState<any>(null);
  const [targetType, setTargetType] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await adminApi.getAuditLogs({
        page,
        limit: PAGE_SIZE,
        targetType: targetType || undefined,
      });
      setData(res);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          (isVi ? 'Không thể tải nhật ký kiểm tra' : 'Failed to load audit logs'),
      );
    } finally {
      setLoading(false);
    }
  }, [page, targetType, isVi]);

  useEffect(() => {
    load();
  }, [load]);

  const roleLabel = (role?: string) => {
    const r = String(role || '').toLowerCase();
    if (!isVi) return role || 'system';
    if (r === 'admin') return 'Quản trị viên';
    if (r === 'moderator') return 'Kiểm duyệt viên';
    if (r === 'artist') return 'Nghệ sĩ';
    if (r === 'listener') return 'Người nghe';
    return role || 'Hệ thống';
  };

  const targetTypeLabel = (tt?: string) => {
    const k = String(tt || '').toLowerCase();
    if (!isVi) return tt || '—';
    const map: Record<string, string> = {
      track: 'Bài hát',
      playlist: 'Danh sách phát',
      artist: 'Nghệ sĩ',
      artist_application: 'Đơn nghệ sĩ',
      user: 'Người dùng',
      discount: 'Mã giảm giá',
      music_report: 'Báo cáo nhạc',
      backup: 'Sao lưu',
      media: 'Media CDN',
      moderation: 'Kiểm duyệt',
    };
    return map[k] || tt || '—';
  };

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>
            {isVi ? 'BẢO MẬT & QUẢN TRỊ' : 'SECURITY & GOVERNANCE'}
          </span>
          <h2 className={styles.pageTitle}>
            {isVi ? 'Nhật ký kiểm tra' : 'Audit Logs'}
          </h2>
          <p className={styles.pageSub}>
            {isVi
              ? 'Bản ghi bất biến toàn bộ hành động của quản trị viên và kiểm duyệt viên đối với người dùng, nghệ sĩ, âm nhạc, danh sách phát, mã giảm giá, báo cáo và sao lưu.'
              : 'Immutable record of all administrator and moderator actions across users, artists, music, playlists, discounts, reports, and backups.'}
          </p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label={isVi ? 'Lọc theo đối tượng' : 'Filter by target type'}
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{isVi ? 'Tất cả đối tượng' : 'All Targets'}</option>
            <option value="track">{isVi ? 'Bài hát' : 'Tracks'}</option>
            <option value="playlist">{isVi ? 'Danh sách phát' : 'Playlists'}</option>
            <option value="artist">{isVi ? 'Nghệ sĩ' : 'Artists'}</option>
            <option value="artist_application">{isVi ? 'Đơn nghệ sĩ' : 'Artist Applications'}</option>
            <option value="user">{isVi ? 'Người dùng' : 'Users'}</option>
            <option value="music_report">{isVi ? 'Báo cáo âm nhạc' : 'Music Reports'}</option>
            <option value="discount">{isVi ? 'Mã giảm giá' : 'Discounts'}</option>
            <option value="backup">{isVi ? 'Sao lưu' : 'Backups'}</option>
            <option value="media">{isVi ? 'Media CDN' : 'Media CDN'}</option>
          </select>
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {isVi ? 'Làm mới' : 'Refresh'}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      <section className={styles.card}>
        {loading ? (
          <AdminLoadingSkeleton rows={6} />
        ) : items.length === 0 ? (
          <AdminEmptyState
            title={isVi ? 'Chưa có nhật ký kiểm tra' : 'No audit logs yet'}
            description={
              isVi
                ? 'Mọi hành động quản trị và kiểm duyệt sẽ được ghi nhận tại đây.'
                : 'Administrative and moderation actions will be recorded here.'
            }
          />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{isVi ? 'Thời gian' : 'Timestamp'}</th>
                    <th>{isVi ? 'Người thực hiện' : 'Actor'}</th>
                    <th>{isVi ? 'Hành động' : 'Action'}</th>
                    <th>{isVi ? 'Đối tượng' : 'Target'}</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((log: any) => (
                    <tr key={log.id}>
                      <td className={styles.monoCell}>
                        {new Date(log.createdAt).toLocaleString(locale)}
                      </td>
                      <td>
                        <strong>{log.actorUsername || (isVi ? 'Hệ thống' : 'System')}</strong>{' '}
                        <span className={badgeClassForTone(styles, getRoleBadgeTone(log.actorRole))}>
                          {roleLabel(log.actorRole)}
                        </span>
                      </td>
                      <td>
                        <span className={badgeClassForTone(styles, getAuditActionBadgeTone(log.action))}>
                          {log.action}
                        </span>
                      </td>
                      <td>
                        <div className={styles.rowMedia}>
                          <span className={badgeClassForTone(styles, getTargetTypeBadgeTone(log.targetType))}>
                            {targetTypeLabel(log.targetType)}
                          </span>
                          <span className={styles.idCell} title={log.targetId || ''}>
                            {log.targetId || '—'}
                          </span>
                        </div>
                      </td>
                      <td className={styles.monoCell}>{log.ipAddress || '—'}</td>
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
    </div>
  );
};

export default AdminAuditLogsPage;
