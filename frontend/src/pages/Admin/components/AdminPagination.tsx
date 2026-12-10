import React from 'react';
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
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className={styles.paginationBar}>
      <span className={styles.paginationMeta}>
        Showing <strong>{start}–{end}</strong> of <strong>{total}</strong>
      </span>
      <div className={styles.paginationControls}>
        <button
          type="button"
          className={styles.btn}
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <Icon name="ChevronLeft" size={14} />
          <span>Previous</span>
        </button>
        <span className={styles.paginationPage}>
          {page} / {totalPages}
        </span>
        <button
          type="button"
          className={styles.btn}
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          <span>Next</span>
          <Icon name="ChevronRight" size={14} />
        </button>
      </div>
    </div>
  );
};
