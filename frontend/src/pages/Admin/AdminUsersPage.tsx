import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import { useAuth } from '../../hooks/useAuth';
import { AdminDialog, ConfirmDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { badgeClassForTone, getRoleBadgeTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const PAGE_SIZE = 10;
const USER_ROLES = ['listener', 'artist', 'moderator', 'admin'] as const;
type UserRole = (typeof USER_ROLES)[number];

const ROLE_DESC_KEYS: Record<UserRole, string> = {
  listener: 'admin.users.roleDescListener',
  artist: 'admin.users.roleDescArtist',
  moderator: 'admin.users.roleDescModerator',
  admin: 'admin.users.roleDescAdmin',
};

const AdminUsersPage = () => {
  const { t, i18n } = useTranslation();
  const isVi = (i18n.language || 'vi').startsWith('vi');
  const { notify } = useAdminToast();
  const { user: currentUser, profile: currentProfile } = useAuth();
  const currentUserId = currentUser?.id || currentUser?.userId || currentProfile?.userId || null;

  const [users, setUsers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [verifiedFilter, setVerifiedFilter] = useState('all');
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [page, setPage] = useState(1);

  const [roleTarget, setRoleTarget] = useState<any | null>(null);
  const [nextRole, setNextRole] = useState<UserRole>('listener');
  const [editUser, setEditUser] = useState<any | null>(null);
  const [grantTarget, setGrantTarget] = useState<any | null>(null);
  const [grantInterval, setGrantInterval] = useState<'monthly' | 'yearly'>('monthly');
  const [revokeTarget, setRevokeTarget] = useState<any | null>(null);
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

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleTarget) return;
    setBusy(true);
    try {
      await adminApi.changeUserRole(roleTarget.id, nextRole);
      notify(
        t('admin.users.roleChangeSuccess', {
          name: roleTarget.username,
          role: t(`admin.common.${nextRole}`, { defaultValue: nextRole }),
        }),
        'success',
      );
      setRoleTarget(null);
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.users.roleChangeError'), 'error');
    } finally {
      setBusy(false);
    }
  };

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

  const handleGrantPremium = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantTarget) return;
    setBusy(true);
    try {
      await adminApi.grantUserPremium(grantTarget.id, grantInterval);
      notify(
        isVi
          ? `Đã cấp gói Premium (${grantInterval === 'yearly' ? '1 năm' : '1 tháng'}) cho ${grantTarget.username}.`
          : `Granted Premium (${grantInterval}) to ${grantTarget.username}.`,
        'success',
      );
      setGrantTarget(null);
      await load();
    } catch (err: any) {
      notify(
        err?.response?.data?.message ||
          (isVi ? 'Không thể cấp Premium cho người dùng.' : 'Failed to grant Premium.'),
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevokePremium = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await adminApi.revokeUserPremium(revokeTarget.id);
      notify(
        isVi
          ? `Đã tước quyền Premium của ${revokeTarget.username}.`
          : `Revoked Premium from ${revokeTarget.username}.`,
        'success',
      );
      setRevokeTarget(null);
      await load();
    } catch (err: any) {
      notify(
        err?.response?.data?.message ||
          (isVi ? 'Không thể tước quyền Premium.' : 'Failed to revoke Premium.'),
        'error',
      );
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
                const isSelf = Boolean(currentUserId && u.id === currentUserId);
                const currentRole = (u.role || 'listener') as UserRole;
                return (
                  <tr key={u.id}>
                    <td>
                      <div className={styles.rowMedia}>
                        <span className={styles.avatar}>
                          {(u.username || '?').charAt(0).toUpperCase()}
                        </span>
                        <strong>{u.username}</strong>
                        {isSelf && (
                          <span className={badgeClassForTone(styles, 'info')}>
                            {t('admin.users.youBadge')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className={styles.monoCell}>{u.email}</td>
                    <td>
                      <span className={badgeClassForTone(styles, getRoleBadgeTone(u.role))}>
                        {t(`admin.common.${currentRole}`, { defaultValue: currentRole })}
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
                          disabled={isSelf}
                          title={isSelf ? t('admin.users.cannotChangeOwnRole') : t('admin.users.changeRole')}
                          onClick={() => {
                            setRoleTarget(u);
                            setNextRole(currentRole);
                          }}
                        >
                          {t('admin.users.changeRole')}
                        </button>
                        {!isPremium ? (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnPrimary}`}
                            onClick={() => {
                              setGrantInterval('monthly');
                              setGrantTarget(u);
                            }}
                          >
                            {isVi ? 'Cấp Premium' : 'Grant Premium'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            onClick={() => setRevokeTarget(u)}
                          >
                            {isVi ? 'Tước Premium' : 'Revoke Premium'}
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() =>
                            setEditUser({
                              id: u.id,
                              username: u.username,
                              role: currentRole,
                              isVerified,
                            })
                          }
                        >
                          {t('admin.common.edit')}
                        </button>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnDanger}`}
                          disabled={isSelf}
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
        open={Boolean(roleTarget)}
        title={
          roleTarget
            ? t('admin.users.changeRoleTitle', { name: roleTarget.username })
            : t('admin.users.changeRole')
        }
        description={t('admin.users.changeRoleDesc')}
        onClose={() => setRoleTarget(null)}
      >
        {roleTarget && (
          <form onSubmit={handleSaveRole}>
            <div className={styles.fieldGroup}>
              <span className={styles.fieldLabel}>{t('admin.users.currentRole')}</span>
              <div>
                <span className={badgeClassForTone(styles, getRoleBadgeTone(roleTarget.role))}>
                  {t(`admin.common.${roleTarget.role || 'listener'}`, {
                    defaultValue: roleTarget.role || 'listener',
                  })}
                </span>
              </div>
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor="admin-change-user-role" className={styles.fieldLabel}>
                {t('admin.users.newRole')}
              </label>
              <select
                id="admin-change-user-role"
                className={styles.select}
                value={nextRole}
                onChange={(e) => setNextRole(e.target.value as UserRole)}
              >
                {USER_ROLES.map((roleOpt) => (
                  <option key={roleOpt} value={roleOpt}>
                    {t(`admin.common.${roleOpt}`)}
                  </option>
                ))}
              </select>
              <p className={styles.modalDesc} style={{ marginTop: 6 }}>
                {t(ROLE_DESC_KEYS[nextRole])}
              </p>
            </div>
            {nextRole === 'admin' && roleTarget.role !== 'admin' && (
              <p
                className={styles.modalBodyText}
                style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--status-warning-bg)',
                  border: '1px solid var(--status-warning-border)',
                  color: 'var(--status-warning)',
                  fontSize: '0.8rem',
                }}
              >
                {t('admin.users.roleWarningAdmin')}
              </p>
            )}
            {nextRole === 'moderator' && roleTarget.role !== 'moderator' && (
              <p
                className={styles.modalBodyText}
                style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--status-info-bg)',
                  border: '1px solid var(--status-info-border)',
                  color: 'var(--status-info)',
                  fontSize: '0.8rem',
                }}
              >
                {t('admin.users.roleWarningModerator')}
              </p>
            )}
            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.btn}
                onClick={() => setRoleTarget(null)}
                disabled={busy}
              >
                {t('admin.common.cancel')}
              </button>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={busy || nextRole === (roleTarget.role || 'listener')}
              >
                {busy ? t('admin.common.saving') : t('admin.users.confirmRoleChange')}
              </button>
            </div>
          </form>
        )}
      </AdminDialog>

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
                disabled={Boolean(currentUserId && editUser.id === currentUserId)}
                onChange={(e) => setEditUser({ ...editUser, role: e.target.value })}
              >
                <option value="listener">{t('admin.common.listener')}</option>
                <option value="artist">{t('admin.common.artist')}</option>
                <option value="moderator">{t('admin.common.moderator')}</option>
                <option value="admin">{t('admin.common.admin')}</option>
              </select>
              {currentUserId && editUser.id === currentUserId && (
                <p className={styles.modalDesc} style={{ marginTop: 6 }}>
                  {t('admin.users.cannotChangeOwnRole')}
                </p>
              )}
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

      <AdminDialog
        open={Boolean(grantTarget)}
        title={
          grantTarget
            ? isVi
              ? `Cấp Premium cho ${grantTarget.username}`
              : `Grant Premium to ${grantTarget.username}`
            : ''
        }
        description={
          isVi
            ? 'Kích hoạt gói Resonance Premium ngay lập tức cho tài khoản miễn phí này.'
            : 'Activate Resonance Premium immediately for this Free account.'
        }
        onClose={() => setGrantTarget(null)}
      >
        {grantTarget && (
          <form onSubmit={handleGrantPremium}>
            <div className={styles.fieldGroup}>
              <label htmlFor="admin-grant-interval" className={styles.fieldLabel}>
                {isVi ? 'Thời hạn gói' : 'Billing Duration'}
              </label>
              <select
                id="admin-grant-interval"
                className={styles.select}
                value={grantInterval}
                onChange={(e) => setGrantInterval(e.target.value as 'monthly' | 'yearly')}
              >
                <option value="monthly">{isVi ? 'Premium 1 tháng' : 'Premium Monthly (1 month)'}</option>
                <option value="yearly">{isVi ? 'Premium 1 năm' : 'Premium Yearly (12 months)'}</option>
              </select>
            </div>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setGrantTarget(null)} disabled={busy}>
                {t('admin.common.cancel')}
              </button>
              <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy}>
                {busy
                  ? t('admin.common.saving')
                  : isVi
                    ? 'Xác nhận cấp Premium'
                    : 'Confirm Grant Premium'}
              </button>
            </div>
          </form>
        )}
      </AdminDialog>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title={isVi ? 'Tước quyền Premium' : 'Revoke Premium'}
        description={
          revokeTarget
            ? isVi
              ? `Bạn có chắc chắn muốn tước gói Premium của ${revokeTarget.username} (${revokeTarget.email})? Tài khoản sẽ chuyển về gói Miễn phí ngay lập tức.`
              : `Are you sure you want to revoke Premium from ${revokeTarget.username} (${revokeTarget.email})? The account will revert to Free immediately.`
            : ''
        }
        confirmLabel={isVi ? 'Xác nhận tước Premium' : 'Revoke Premium'}
        busy={busy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={handleRevokePremium}
      />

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
