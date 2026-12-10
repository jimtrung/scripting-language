import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import styles from './AdminLayout.module.css';

const AdminUsersPage = () => {
  const { t } = useTranslation();
  const [users, setUsers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [editUser, setEditUser] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const data = await adminApi.getUsers();
      setUsers(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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
      const matchesRole = roleFilter === 'all' || role === roleFilter;
      return matchesQ && matchesRole;
    });

    if (!sort) return list;
    return [...list].sort((a, b) => {
      const av = String(a[sort.key] ?? '').toLowerCase();
      const bv = String(b[sort.key] ?? '').toLowerCase();
      if (av < bv) return sort.dir === 'asc' ? -1 : 1;
      if (av > bv) return sort.dir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [users, search, roleFilter, sort]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await adminApi.updateUserRole(editUser.id, editUser.role, Boolean(editUser.isVerified));
      setFeedback(`Updated user "${editUser.username}".`);
      setEditUser(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to update user.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await adminApi.deleteUser(deleteTarget.id);
      setFeedback(`Deleted user "${deleteTarget.username}".`);
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to delete user.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <h2 className={styles.pageTitle}>{t('common.manageUsers')}</h2>
          <p className={styles.pageSub}>{filtered.length} users shown</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.select}
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">All Roles</option>
            <option value="listener">Listener</option>
            <option value="artist">Artist</option>
            <option value="admin">Admin</option>
          </select>
          <input
            type="text"
            className={styles.input}
            placeholder="Search username or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </header>

      {feedback && <div className={styles.feedback}>{feedback}</div>}
      {error && <div className={styles.errorBox}>{error}</div>}

      {loading ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading users...</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.thSortable} onClick={() => toggleSort('username')}>
                  User {sort?.key === 'username' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('email')}>
                  Email {sort?.key === 'email' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('role')}>
                  Role {sort?.key === 'role' ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                </th>
                <th>Verified</th>
                <th>Premium</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => {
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
                    <td>{u.email}</td>
                    <td>
                      <span
                        className={`${styles.badge} ${u.role === 'admin' ? styles.badgeAccent : ''}`}
                      >
                        {u.role || 'listener'}
                      </span>
                    </td>
                    <td>
                      <span className={`${styles.badge} ${isVerified ? styles.badgeAccent : styles.badgeWarn}`}>
                        {isVerified ? 'Verified' : 'Pending'}
                      </span>
                    </td>
                    <td>
                      <span className={`${styles.badge} ${isPremium ? styles.badgeAccent : ''}`}>
                        {isPremium ? 'Premium' : 'Free'}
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
                          Edit
                        </button>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnDanger}`}
                          onClick={() => setDeleteTarget(u)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editUser && (
        <div className={styles.modalOverlay}>
          <div className={styles.modal}>
            <h3 className={styles.modalTitle}>Edit User: {editUser.username}</h3>
            <form onSubmit={handleSaveEdit}>
              <div style={{ marginBottom: 12 }}>
                <label style={{ display: 'block', fontSize: 12, marginBottom: 6, color: 'var(--text-secondary)' }}>
                  Role
                </label>
                <select
                  className={styles.select}
                  style={{ width: '100%' }}
                  value={editUser.role}
                  onChange={(e) => setEditUser({ ...editUser, role: e.target.value })}
                >
                  <option value="listener">Listener</option>
                  <option value="artist">Artist</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={editUser.isVerified}
                  onChange={(e) => setEditUser({ ...editUser, isVerified: e.target.checked })}
                />
                <span>Verified Account</span>
              </label>
              <div className={styles.modalActions}>
                <button type="button" className={styles.btn} onClick={() => setEditUser(null)}>
                  Cancel
                </button>
                <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy}>
                  {busy ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className={styles.modalOverlay}>
          <div className={styles.modal}>
            <h3 className={styles.modalTitle}>Delete User</h3>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>
              Permanently delete user <strong>{deleteTarget.username}</strong>? This action cannot be undone.
            </p>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnDanger}`}
                disabled={busy}
                onClick={handleDelete}
              >
                {busy ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminUsersPage;
