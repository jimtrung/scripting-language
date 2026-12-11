import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icons/Icons';
import styles from '../AdminLayout.module.css';

interface AdminPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}

export const AdminPagination: React.FC<AdminPaginationProps> = ({
  page,
  pageSize,
  total,
  onPageChange,
}) => {
  const { t } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className={styles.paginationBar}>
      <span className={styles.paginationMeta}>
        {t('admin.pagination.showing')} <strong>{start}–{end}</strong> {t('admin.pagination.of')} <strong>{total}</strong>
      </span>
      <div className={styles.paginationControls}>
        <button
          type="button"
          className={styles.btn}
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label={t('admin.pagination.previous')}
        >
          <Icon name="ChevronLeft" size={14} />
          <span>{t('admin.pagination.previous')}</span>
        </button>
        <span className={styles.paginationPage}>
          {page} / {totalPages}
        </span>
        <button
          type="button"
          className={styles.btn}
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label={t('admin.pagination.next')}
        >
          <span>{t('admin.pagination.next')}</span>
          <Icon name="ChevronRight" size={14} />
        </button>
      </div>
    </div>
  );
};
