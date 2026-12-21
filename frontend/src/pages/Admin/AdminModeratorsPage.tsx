import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  moderationApi,
  type AdminModeratorRecord,
  type PermissionCatalogItem,
} from '../../api/moderation.api';
import { adminApi } from '../../api/admin.api';
import { AdminDialog } from './components/AdminDialog';
import { AdminEmptyState, AdminErrorState, AdminLoadingSkeleton } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import { badgeClassForTone } from './utils/semanticBadges';
import styles from './AdminLayout.module.css';

const AdminModeratorsPage: React.FC = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();

  const [moderators, setModerators] = useState<AdminModeratorRecord[]>([]);
  const [catalog, setCatalog] = useState<PermissionCatalogItem[]>([]);
  const [candidates, setCandidates] = useState<any[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Permission editor modal
  const [permModal, setPermModal] = useState<{
    open: boolean;
    mod: AdminModeratorRecord | null;
    selected: Set<string>;
    saving: boolean;
  }>({ open: false, mod: null, selected: new Set(), saving: false });

  // Activity modal
  const [activityModal, setActivityModal] = useState<{
    open: boolean;
    mod: AdminModeratorRecord | null;
    items: any[];
    loading: boolean;
  }>({ open: false, mod: null, items: [], loading: false });

  // Suspend modal
  const [suspendModal, setSuspendModal] = useState<{
    open: boolean;
    mod: AdminModeratorRecord | null;
    reason: string;
  }>({ open: false, mod: null, reason: '' });

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [mods, cat, allUsers] = await Promise.all([
        moderationApi.adminListModerators(),
        moderationApi.adminGetPermissionsCatalog(),
        adminApi.getUsers(),
      ]);
      setModerators(mods);
      setCatalog(cat.permissions || []);
      setCandidates(
        (allUsers || []).filter((u: any) => u.role === 'listener' || u.role === 'artist'),
      );
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load moderator RBAC data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const groupedCatalog = useMemo(() => {
    const map = new Map<string, PermissionCatalogItem[]>();
    for (const p of catalog) {
      if (!map.has(p.group)) map.set(p.group, []);
      map.get(p.group)!.push(p);
    }
    return [...map.entries()];
  }, [catalog]);

  const handleAssign = async () => {
    if (!selectedCandidateId) return;
    setBusyId('assign');
    try {
      await moderationApi.adminAssignModerator(selectedCandidateId);
      notify('Assigned Moderator role with least-privilege defaults.', 'success');
      setSelectedCandidateId('');
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to assign moderator.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevoke = async (mod: AdminModeratorRecord) => {
    setBusyId(mod.id);
    try {
      await moderationApi.adminRevokeModerator(mod.id);
      notify(`Revoked Moderator role from ${mod.username}.`, 'success');
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to revoke moderator role.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const openPermissionsModal = (mod: AdminModeratorRecord) => {
    setPermModal({
      open: true,
      mod,
      selected: new Set(mod.effectivePermissions || []),
      saving: false,
    });
  };

  const handleSavePermissions = async () => {
    if (!permModal.mod) return;
    setPermModal((prev) => ({ ...prev, saving: true }));
    try {
      const grant: string[] = [];
      const revoke: string[] = [];
      for (const p of catalog) {
        if (permModal.selected.has(p.code)) grant.push(p.code);
        else revoke.push(p.code);
      }
      await moderationApi.adminUpdateModeratorPermissions(permModal.mod.id, {
        grant,
        revoke,
      });
      notify(`Updated permissions for ${permModal.mod.username}.`, 'success');
      setPermModal({ open: false, mod: null, selected: new Set(), saving: false });
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to update permissions.', 'error');
      setPermModal((prev) => ({ ...prev, saving: false }));
    }
  };

  const handleResetDefaults = async () => {
    if (!permModal.mod) return;
    setPermModal((prev) => ({ ...prev, saving: true }));
    try {
      await moderationApi.adminUpdateModeratorPermissions(permModal.mod.id, {
        resetToDefaults: true,
      });
      notify(`Reset ${permModal.mod.username} to least-privilege defaults.`, 'success');
      setPermModal({ open: false, mod: null, selected: new Set(), saving: false });
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to reset permissions.', 'error');
      setPermModal((prev) => ({ ...prev, saving: false }));
    }
  };

  const openActivityModal = async (mod: AdminModeratorRecord) => {
    setActivityModal({ open: true, mod, items: [], loading: true });
    try {
      const res = await moderationApi.adminGetModeratorActivity(mod.id);
      setActivityModal({ open: true, mod, items: res.items || [], loading: false });
    } catch {
      setActivityModal({ open: true, mod, items: [], loading: false });
    }
  };

  const handleConfirmSuspend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendModal.mod || suspendModal.reason.trim().length < 3) return;
    setBusyId(suspendModal.mod.id);
    try {
      await moderationApi.adminSuspendModerator(suspendModal.mod.id, suspendModal.reason.trim());
      notify(`Suspended moderator ${suspendModal.mod.username}.`, 'success');
      setSuspendModal({ open: false, mod: null, reason: '' });
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to suspend moderator.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (mod: AdminModeratorRecord) => {
    setBusyId(mod.id);
    try {
      await moderationApi.adminRestoreModerator(mod.id, 'Restored by administrator');
      notify(`Restored moderator ${mod.username}.`, 'success');
      await load();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to restore moderator.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('adminModerators.overline')}</span>
          <h2 className={styles.pageTitle}>{t('adminModerators.title')}</h2>
          <p className={styles.pageSub}>{t('adminModerators.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <select
            className={styles.input}
            aria-label={t('adminModerators.selectUser')}
            value={selectedCandidateId}
            onChange={(e) => setSelectedCandidateId(e.target.value)}
            style={{ minWidth: 220 }}
          >
            <option value="">{t('adminModerators.selectUser')}</option>
            {candidates.map((u: any) => (
              <option key={u.id} value={u.id}>
                {u.username} ({u.role})
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={!selectedCandidateId || busyId === 'assign'}
            onClick={handleAssign}
          >
            {t('adminModerators.assignBtn')}
          </button>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={5} />
      ) : moderators.length === 0 ? (
        <AdminEmptyState
          title={t('adminModerators.emptyTitle')}
          description={t('adminModerators.emptyDesc')}
        />
      ) : (
        <section className={styles.card}>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t('adminModerators.colModerator')}</th>
                  <th>{t('adminModerators.colStatus')}</th>
                  <th>{t('adminModerators.colPermissions')}</th>
                  <th>{t('adminModerators.colActivity')}</th>
                  <th style={{ textAlign: 'right' }}>{t('adminModerators.colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {moderators.map((mod) => (
                  <tr key={mod.id}>
                    <td>
                      <strong>{mod.username}</strong>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{mod.email}</div>
                    </td>
                    <td>
                      <span
                        className={badgeClassForTone(
                          styles,
                          mod.isSuspended ? 'danger' : 'success',
                        )}
                      >
                        {mod.isSuspended ? 'Suspended' : 'Active'}
                      </span>
                    </td>
                    <td>
                      <strong>{mod.effectivePermissions.length}</strong> / {catalog.length}
                      {mod.overrides.length > 0 && (
                        <span style={{ marginLeft: 8, fontSize: 11.5, color: 'var(--status-info)' }}>
                          ({mod.overrides.length} custom)
                        </span>
                      )}
                    </td>
                    <td>
                      <div>{mod.actionsLast30d} actions</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {mod.lastActiveAt
                          ? `Last: ${new Date(mod.lastActiveAt).toLocaleDateString()}`
                          : 'No recent activity'}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          onClick={() => openPermissionsModal(mod)}
                        >
                          {t('adminModerators.permissionsBtn')}
                        </button>
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() => openActivityModal(mod)}
                        >
                          {t('adminModerators.activityBtn')}
                        </button>
                        {!mod.isSuspended ? (
                          <button
                            type="button"
                            className={styles.btn}
                            disabled={busyId === mod.id}
                            onClick={() => setSuspendModal({ open: true, mod, reason: '' })}
                          >
                            {t('adminModerators.suspendBtn')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={styles.btn}
                            disabled={busyId === mod.id}
                            onClick={() => handleRestore(mod)}
                          >
                            {t('adminModerators.restoreBtn')}
                          </button>
                        )}
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnDanger}`}
                          disabled={busyId === mod.id}
                          onClick={() => handleRevoke(mod)}
                        >
                          {t('adminModerators.revokeBtn')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Fine-Grained Permission Editor Modal */}
      <AdminDialog
        open={permModal.open}
        title={t('adminModerators.permModalTitle', { username: permModal.mod?.username || '' })}
        description={t('adminModerators.permModalDesc')}
        onClose={() => setPermModal((prev) => ({ ...prev, open: false }))}
      >
        <div style={{ display: 'grid', gap: 14, maxHeight: '62vh', overflowY: 'auto' }}>
          {groupedCatalog.map(([group, items]) => (
            <div key={group} style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
              <strong style={{ display: 'block', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent-primary)', marginBottom: 8 }}>
                {group}
              </strong>
              <div style={{ display: 'grid', gap: 6 }}>
                {items.map((p) => {
                  const checked = permModal.selected.has(p.code);
                  return (
                    <label
                      key={p.code}
                      style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, cursor: 'pointer' }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const next = new Set(permModal.selected);
                          if (checked) next.delete(p.code);
                          else next.add(p.code);
                          setPermModal((prev) => ({ ...prev, selected: next }));
                        }}
                      />
                      <span>
                        <strong>{p.label}</strong>{' '}
                        <code style={{ fontSize: 11, color: 'var(--text-muted)' }}>({p.code})</code>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                          {p.description}
                        </div>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14, gap: 8 }}>
          <button type="button" className={styles.btn} disabled={permModal.saving} onClick={handleResetDefaults}>
            {t('adminModerators.resetDefaults')}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={styles.btn}
              onClick={() => setPermModal((prev) => ({ ...prev, open: false }))}
            >
              {t('adminModerators.cancel')}
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={permModal.saving}
              onClick={handleSavePermissions}
            >
              {permModal.saving ? t('adminModerators.saving') : t('adminModerators.savePermissions')}
            </button>
          </div>
        </div>
      </AdminDialog>

      {/* Moderator Activity Modal */}
      <AdminDialog
        open={activityModal.open}
        size="xl"
        title={t('adminModerators.activityModalTitle', { username: activityModal.mod?.username || '' })}
        description={t('adminModerators.activityModalDesc')}
        onClose={() => setActivityModal((prev) => ({ ...prev, open: false }))}
      >
        {activityModal.loading ? (
          <AdminLoadingSkeleton rows={4} />
        ) : activityModal.items.length === 0 ? (
          <AdminEmptyState
            title={t('adminModerators.noActivityTitle')}
            description={t('adminModerators.noActivityDesc')}
          />
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t('moderator.colAction')}</th>
                  <th>{t('moderator.colTarget')}</th>
                  <th>{t('moderator.colReason')}</th>
                  <th style={{ whiteSpace: 'nowrap' }}>{t('moderator.colTimestamp')}</th>
                </tr>
              </thead>
              <tbody>
                {activityModal.items.map((item) => (
                  <tr key={item.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{item.action}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{item.targetType}</td>
                    <td>{item.detailsJson?.reason || '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {new Date(item.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminDialog>

      {/* Suspend Moderator Modal */}
      <AdminDialog
        open={suspendModal.open}
        title={t('adminModerators.suspendModalTitle', { username: suspendModal.mod?.username || '' })}
        description={t('adminModerators.suspendModalDesc')}
        onClose={() => setSuspendModal({ open: false, mod: null, reason: '' })}
      >
        <form onSubmit={handleConfirmSuspend} style={{ display: 'grid', gap: 12 }}>
          <input
            type="text"
            className={styles.input}
            required
            minLength={3}
            placeholder={t('adminModerators.suspendPlaceholder')}
            value={suspendModal.reason}
            onChange={(e) => setSuspendModal((prev) => ({ ...prev, reason: e.target.value }))}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className={styles.btn}
              onClick={() => setSuspendModal({ open: false, mod: null, reason: '' })}
            >
              {t('adminModerators.cancel')}
            </button>
            <button type="submit" className={`${styles.btn} ${styles.btnDanger}`}>
              {t('adminModerators.confirmSuspend')}
            </button>
          </div>
        </form>
      </AdminDialog>
    </div>
  );
};

export default AdminModeratorsPage;
