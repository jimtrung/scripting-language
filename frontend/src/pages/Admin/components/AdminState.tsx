import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../../../components/Icons/Icons';
import styles from '../AdminLayout.module.css';

export const AdminLoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className={styles.skeletonWrap} aria-busy="true" aria-label="Loading data">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className={styles.skeletonRow} />
    ))}
  </div>
);

export const AdminEmptyState: React.FC<{
  icon?: IconName;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon = 'Search', title, description, action }) => (
  <div className={styles.stateBox}>
    <span className={styles.stateIcon} aria-hidden="true">
      <Icon name={icon} size={22} />
    </span>
    <h3 className={styles.stateTitle}>{title}</h3>
    <p className={styles.stateDesc}>{description}</p>
    {action && <div style={{ marginTop: 12 }}>{action}</div>}
  </div>
);

export const AdminErrorState: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => {
  const { t } = useTranslation();
  return (
    <div className={styles.errorStateBox} role="alert">
      <div className={styles.errorStateHead}>
        <Icon name="AlertTriangle" size={18} />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button type="button" className={styles.btn} onClick={onRetry}>
          {t('admin.retry')}
        </button>
      )}
    </div>
  );
};
