import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../../api/admin.api';
import { useAdminToast } from './components/AdminToast';
import {
  AdminLoadingSkeleton,
  AdminEmptyState,
  AdminErrorState,
} from './components/AdminState';
import ui from './AdminLayout.module.css';

interface BackupRecord {
  id: string;
  databaseName: string;
  fileName: string;
  fileSize?: number;
  fileSizeBytes?: number;
  sha256Hash?: string;
  sha256Ciphertext?: string;
  plaintextSha256?: string;
  encryptionAlg?: string;
  encryptionAlgorithm?: string;
  status: string;
  triggerType?: string;
  errorMessage?: string | null;
  verifiedAt?: string | null;
  createdAt: string;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export const AdminBackupsPage = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [retention, setRetention] = useState<{ retentionDays?: number; maxCount?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const loadBackups = async () => {
    setLoading(true);
    setError(null);
    try {
      const res: any = await adminApi.listBackups();
      setBackups(Array.isArray(res) ? res : res?.backups || []);
      setRetention(res?.retentionPolicy || null);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.backups.loadError'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBackups();
  }, []);

  const handleCreateBackup = async () => {
    setCreating(true);
    try {
      await adminApi.createBackup();
      notify(t('admin.backups.createSuccess'), 'success');
      await loadBackups();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.backups.createError'), 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleVerifyBackup = async (id: string) => {
    setVerifyingId(id);
    try {
      const res = await adminApi.verifyBackup(id);
      if (res?.verified) {
        notify(
          t('admin.backups.verifySuccess', { size: formatBytes(res.decryptedBytes) }),
          'success',
        );
      } else {
        notify(t('admin.backups.verifyFailed'), 'error');
      }
      await loadBackups();
    } catch (err: any) {
      notify(err?.response?.data?.message || t('admin.backups.verifyFailed'), 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  if (loading) return <AdminLoadingSkeleton rows={5} />;
  if (error) return <AdminErrorState message={error} onRetry={loadBackups} />;

  return (
    <div className={ui.pageStack}>
      <div className={ui.pageHeader}>
        <div>
          <h1 className={ui.pageTitle}>{t('admin.backups.title')}</h1>
          <p className={ui.pageSubtitle}>
            {t('admin.backups.subtitle')}
            {retention
              ? ` ${t('admin.backups.retention', { days: retention.retentionDays ?? 14, max: retention.maxCount ?? 20 })}`
              : ''}
          </p>
        </div>
        <div className={ui.headerActions}>
          <button
            type="button"
            className={ui.btnPrimary}
            onClick={handleCreateBackup}
            disabled={creating}
          >
            {creating ? t('admin.backups.creating') : t('admin.backups.runManual')}
          </button>
        </div>
      </div>

      <section className={ui.panel}>
        {backups.length === 0 ? (
          <AdminEmptyState
            title={t('admin.backups.emptyTitle')}
            description={t('admin.backups.emptyDesc')}
          />
        ) : (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>{t('admin.backups.colFile')}</th>
                  <th>{t('admin.backups.colSize')}</th>
                  <th>{t('admin.backups.colAlgorithm')}</th>
                  <th>{t('admin.backups.colSha256')}</th>
                  <th>{t('admin.backups.colStatus')}</th>
                  <th>{t('admin.backups.colCreated')}</th>
                  <th style={{ textAlign: 'right' }}>{t('admin.backups.colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => {
                  const sizeVal = Number(b.fileSize ?? b.fileSizeBytes ?? 0);
                  const algVal = b.encryptionAlg || b.encryptionAlgorithm || 'aes-256-gcm';
                  const hashVal = b.sha256Hash || b.sha256Ciphertext || '';
                  const statusLower = (b.status || '').toLowerCase();
                  const isOk = statusLower === 'verified' || statusLower === 'completed';
                  return (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.fileName}</strong>
                      <div className={ui.mutedCell}>
                        {b.databaseName}
                        {b.errorMessage ? ` — ${b.errorMessage}` : ''}
                      </div>
                    </td>
                    <td>{formatBytes(sizeVal)}</td>
                    <td>
                      <span className={ui.badgeNeutral}>{algVal}</span>
                    </td>
                    <td>
                      <code style={{ fontSize: 12 }}>
                        {hashVal ? `${hashVal.slice(0, 16)}…` : '—'}
                      </code>
                    </td>
                    <td>
                      <span className={isOk ? ui.badgeSuccess : ui.badgeDanger}>
                        {t(`admin.backups.statuses.${b.status}`, { defaultValue: b.status })}
                      </span>
                    </td>
                    <td>{new Date(b.createdAt).toLocaleString()}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className={ui.btnSecondary}
                        onClick={() => handleVerifyBackup(b.id)}
                        disabled={verifyingId === b.id || !isOk}
                      >
                        {verifyingId === b.id ? t('admin.backups.verifying') : t('admin.backups.verifyBtn')}
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default AdminBackupsPage;
