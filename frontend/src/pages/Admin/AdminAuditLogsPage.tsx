import { useCallback, useEffect, useState } from 'react';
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
      setError(err?.response?.data?.message || 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [page, targetType]);

  useEffect(() => {
    load();
  }, [load]);

  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>SECURITY &amp; GOVERNANCE</span>
          <h2 className={styles.pageTitle}>Audit Logs</h2>
          <p className={styles.pageSub}>
            Immutable record of administrative content moderation, user updates, and deletions.
          </p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label="Filter by target type"
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Targets</option>
            <option value="track">Tracks</option>
            <option value="playlist">Playlists</option>
            <option value="artist">Artists</option>
            <option value="user">Users</option>
          </select>
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            Refresh
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      <section className={styles.card}>
        {loading ? (
          <AdminLoadingSkeleton rows={6} />
        ) : items.length === 0 ? (
          <AdminEmptyState title="No audit logs yet" description="Administrative actions will be recorded here." />
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Target</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((log: any) => (
                    <tr key={log.id}>
                      <td className={styles.monoCell}>
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <strong>{log.actorUsername || 'System'}</strong>{' '}
                        <span className={badgeClassForTone(styles, getRoleBadgeTone(log.actorRole))}>
                          {log.actorRole}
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
                            {log.targetType}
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
