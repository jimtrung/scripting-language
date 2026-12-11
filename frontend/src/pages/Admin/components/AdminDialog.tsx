import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icons/Icons';
import styles from '../AdminLayout.module.css';

interface AdminDialogProps {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const AdminDialog: React.FC<AdminDialogProps> = ({
  open,
  title,
  description,
  onClose,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={styles.modalOverlay}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-dialog-title"
      >
        <div className={styles.modalHeader}>
          <div>
            <h3 id="admin-dialog-title" className={styles.modalTitle}>
              {title}
            </h3>
            {description && <p className={styles.modalDesc}>{description}</p>}
          </div>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Close dialog"
            onClick={onClose}
          >
            <Icon name="Close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  danger = true,
  busy = false,
  onCancel,
  onConfirm,
}) => {
  const { t } = useTranslation();
  return (
    <AdminDialog open={open} title={title} onClose={onCancel}>
      <p className={styles.modalBodyText}>{description}</p>
      <div className={styles.modalActions}>
        <button type="button" className={styles.btn} onClick={onCancel} disabled={busy}>
          {t('admin.common.cancel')}
        </button>
        <button
          type="button"
          className={`${styles.btn} ${danger ? styles.btnDanger : styles.btnPrimary}`}
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? t('admin.dialog.processing') : confirmLabel || t('admin.dialog.confirm')}
        </button>
      </div>
    </AdminDialog>
  );
};
