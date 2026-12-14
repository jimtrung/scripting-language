import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import { AdminDialog, ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { badgeClassForTone, getRoleBadgeTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 10;

const AdminUsersPage = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [users, setUsers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [verifiedFilter, setVerifiedFilter] = useState('all');
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [page, setPage] = useState(1);

  const [editUser, setEditUser] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await adminApi.getUsers();
      setUsers(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.users.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [search, roleFilter, verifiedFilter]);

  const toggleSort = (key: string) => {
    setSort((prev) =>
      prev?.key === key && prev.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' },
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = users.filter((u) => {
      const matchesQ =
        !q ||
        (u.username || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q);
      const role = u.role || 'listener';
      const verified = Boolean(u.isVerified ?? u.is_verified);
      const matchesRole = roleFilter === 'all' || role === roleFilter;
      const matchesVerified =
        verifiedFilter === 'all' ||
        (verifiedFilter === 'verified' ? verified : !verified);
      return matchesQ && matchesRole && matchesVerified;
    });

    if (!sort) return list;
    return [...list].sort((a, b) => {
      const av = String(a[sort.key] ?? '').toLowerCase();
      const bv = String(b[sort.key] ?? '').toLowerCase();
      if (av < bv) return sort.dir === 'asc' ? -1 : 1;
      if (av > bv) return sort.dir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [users, search, roleFilter, verifiedFilter, sort]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page],
  );

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    setBusy(true);
    try {
      await adminApi.updateUserRole(editUser.id, editUser.role, Boolean(editUser.isVerified));
      notify(t('admin.users.updateSuccess', { name: editUser.username, role: t(`admin.common.${editUser.role}`, { defaultValue: editUser.role }) }), 'success');
      setEditUser(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.users.updateError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await adminApi.deleteUser(deleteTarget.id);
      notify(t('admin.users.deleteSuccess', { name: deleteTarget.username }), 'success');
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.users.deleteError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.users.overline')}</span>
          <h2 className={styles.pageTitle}>{t('common.manageUsers')}</h2>
          <p className={styles.pageSub}>{t('admin.users.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">{t('admin.common.allRoles')}</option>
            <option value="listener">{t('admin.common.listener')}</option>
            <option value="artist">{t('admin.common.artist')}</option>
            <option value="moderator">{t('admin.common.moderator')}</option>
            <option value="admin">{t('admin.common.admin')}</option>
          </select>
          <select
            className={styles.select}
            aria-label="Filter by verification"
            value={verifiedFilter}
            onChange={(e) => setVerifiedFilter(e.target.value)}
          >
            <option value="all">{t('admin.common.allStatus')}</option>
            <option value="verified">{t('admin.common.verified')}</option>
            <option value="pending">{t('admin.common.pending')}</option>
          </select>
          <input
            type="search"
            className={styles.input}
            aria-label="Search users"
            placeholder={t('admin.users.searchPlaceholder')}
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
          icon="Users"
          title={t('admin.users.emptyTitle')}
          description={t('admin.users.emptyDesc')}
          action={
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setSearch('');
                setRoleFilter('all');
                setVerifiedFilter('all');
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
                <th className={styles.thSortable} onClick={() => toggleSort('username')}>
                  {t('admin.users.colUser')} {sort?.key === 'username' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('email')}>
                  {t('admin.users.colEmail')} {sort?.key === 'email' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('role')}>
                  {t('admin.users.colRole')} {sort?.key === 'role' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th>{t('admin.users.colStatus')}</th>
                <th>{t('subscription.membershipLabel')}</th>
                <th>{t('admin.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((u) => {
                const isVerified = Boolean(u.isVerified ?? u.is_verified);
                const isPremium = Boolean(u.isPremium ?? u.is_premium);
                return (
                  <tr key={u.id}>
                    <td>
                      <div className={styles.rowMedia}>
                        <span className={styles.avatar}>
                          {(u.username || '?').charAt(0).toUpperCase()}
                        </span>
                        <strong>{u.username}</strong>
                      </div>
                    </td>
                    <td className={styles.monoCell}>{u.email}</td>
                    <td>
                      <span className={badgeClassForTone(styles, getRoleBadgeTone(u.role))}>
                        {t(`admin.common.${u.role || 'listener'}`, { defaultValue: u.role || 'listener' })}
                      </span>
                    </td>
                    <td>
                      <span className={badgeClassForTone(styles, isVerified ? 'success' : 'warning')}>
                        {isVerified ? t('admin.common.verified') : t('admin.common.pending')}
                      </span>
                    </td>
                    <td>
                      <span className={badgeClassForTone(styles, isPremium ? 'purple' : 'neutral')}>
                        {isPremium ? 'Premium' : t('subscription.free')}
                      </span>
                    </td>
                    <td>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() =>
                            setEditUser({
                              id: u.id,
                              username: u.username,
                              role: u.role || 'listener',
                              isVerified,
                            })
                          }
                        >
                          {t('admin.common.edit')}
                        </button>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnDanger}`}
                          onClick={() => setDeleteTarget(u)}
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

      <AdminDialog
        open={Boolean(editUser)}
        title={editUser ? t('admin.users.editUserTitle', { name: editUser.username }) : t('admin.users.editTitle')}
        description={t('admin.users.editDesc')}
        onClose={() => setEditUser(null)}
      >
        {editUser && (
          <form onSubmit={handleSaveEdit}>
            <div className={styles.fieldGroup}>
              <label htmlFor="admin-user-role" className={styles.fieldLabel}>
                {t('admin.users.colRole')}
              </label>
              <select
                id="admin-user-role"
                className={styles.select}
                value={editUser.role}
                onChange={(e) => setEditUser({ ...editUser, role: e.target.value })}
              >
                <option value="listener">{t('admin.common.listener')}</option>
                <option value="artist">{t('admin.common.artist')}</option>
                <option value="moderator">{t('admin.common.moderator')}</option>
                <option value="admin">{t('admin.common.admin')}</option>
              </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={editUser.isVerified}
                onChange={(e) => setEditUser({ ...editUser, isVerified: e.target.checked })}
              />
              <span>{t('admin.users.emailVerified')}</span>
            </label>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setEditUser(null)} disabled={busy}>
                {t('admin.common.cancel')}
              </button>
              <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy}>
                {busy ? t('admin.common.saving') : t('admin.users.saveChanges')}
              </button>
            </div>
          </form>
        )}
      </AdminDialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('admin.users.deleteTitle')}
        description={
          deleteTarget
            ? t('admin.users.deleteConfirm', { name: `${deleteTarget.username} (${deleteTarget.email})` })
            : ''
        }
        confirmLabel={t('admin.users.deleteTitle')}
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
};

export default AdminUsersPage;
