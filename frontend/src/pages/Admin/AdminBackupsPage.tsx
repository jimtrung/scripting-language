import { useEffect, useState } from 'react';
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
  fileSizeBytes: number;
  sha256Ciphertext: string;
  sha256Plaintext: string;
  encryptionAlgorithm: string;
  status: string;
  triggerType: string;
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
      const res = await adminApi.listBackups();
      setBackups(res?.backups || []);
      setRetention(res?.retentionPolicy || null);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Unable to load backup history');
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
      notify('Encrypted database backup created and checksummed.', 'success');
      await loadBackups();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Backup failed', 'error');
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
          `Integrity verified (${formatBytes(res.decryptedBytes)} plaintext, SHA-256 & AES-256-GCM OK).`,
          'success',
        );
      } else {
        notify('Backup integrity verification failed!', 'error');
      }
      await loadBackups();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Verification failed', 'error');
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
          <h1 className={ui.pageTitle}>Database Backups & Integrity</h1>
          <p className={ui.pageSubtitle}>
            AES-256-GCM encrypted PostgreSQL snapshots with SHA-256 integrity verification.
            {retention
              ? ` Retention: ${retention.retentionDays ?? 14} days / max ${retention.maxCount ?? 20} snapshots.`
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
            {creating ? 'Creating Encrypted Backup...' : 'Run Manual Backup'}
          </button>
        </div>
      </div>

      <section className={ui.panel}>
        {backups.length === 0 ? (
          <AdminEmptyState
            title="No backups recorded yet"
            description="Run a manual backup to create an AES-256-GCM encrypted snapshot with SHA-256 checksums."
          />
        ) : (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>Backup File</th>
                  <th>Size</th>
                  <th>Algorithm</th>
                  <th>Ciphertext SHA-256</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.fileName}</strong>
                      <div className={ui.mutedCell}>{b.databaseName} ({b.triggerType})</div>
                    </td>
                    <td>{formatBytes(b.fileSizeBytes)}</td>
                    <td>
                      <span className={ui.badgeNeutral}>{b.encryptionAlgorithm || 'aes-256-gcm'}</span>
                    </td>
                    <td>
                      <code style={{ fontSize: 12 }}>
                        {(b.sha256Ciphertext || '').slice(0, 16)}…
                      </code>
                    </td>
                    <td>
                      <span
                        className={
                          b.status === 'verified' || b.status === 'completed'
                            ? ui.badgeSuccess
                            : ui.badgeDanger
                        }
                      >
                        {b.status}
                      </span>
                    </td>
                    <td>{new Date(b.createdAt).toLocaleString()}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className={ui.btnSecondary}
                        onClick={() => handleVerifyBackup(b.id)}
                        disabled={verifyingId === b.id}
                      >
                        {verifyingId === b.id ? 'Verifying...' : 'Verify Integrity'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default AdminBackupsPage;
