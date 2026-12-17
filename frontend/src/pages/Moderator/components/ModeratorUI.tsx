import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '@/components/Icons/Icons';
import styles from '../ModeratorLayout.module.css';

/* ---------- Page Container & Header ---------- */
export const PageContainer: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className={styles.content}>{children}</div>
);

interface PageHeaderProps {
  overline: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  overline,
  title,
  description,
  actions,
}) => (
  <header className={styles.pageHeader}>
    <div className={styles.pageHeaderCopy}>
      <span className={styles.pageOverline}>{overline}</span>
      <h1 className={styles.pageTitle}>{title}</h1>
      {description && <div className={styles.pageSub}>{description}</div>}
    </div>
    {actions && <div className={styles.toolbar}>{actions}</div>}
  </header>
);

/* ---------- Section Card ---------- */
interface SectionCardProps {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}

export const SectionCard: React.FC<SectionCardProps> = ({
  title,
  subtitle,
  action,
  children,
}) => (
  <section className={styles.card}>
    {(title || action) && (
      <div className={styles.cardHeader}>
        <div>
          {title && <h2 className={styles.cardTitle}>{title}</h2>}
          {subtitle && <p className={styles.cardSub}>{subtitle}</p>}
        </div>
        {action && <div className={styles.toolbar}>{action}</div>}
      </div>
    )}
    {children}
  </section>
);

/* ---------- Stat Card ---------- */
export type StatTone = 'default' | 'accent' | 'success' | 'warn' | 'danger';

interface StatCardProps {
  label: string;
  value: React.ReactNode;
  icon?: IconName;
  tone?: StatTone;
}

const STAT_TONE_CLASS: Record<StatTone, string> = {
  default: '',
  accent: styles.statValueAccent,
  success: styles.statValueSuccess,
  warn: styles.statValueWarn,
  danger: styles.statValueDanger,
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  icon,
  tone = 'default',
}) => (
  <div className={styles.statCard}>
    <div>
      <span className={styles.statLabel}>{label}</span>
      <strong className={`${styles.statValue} ${STAT_TONE_CLASS[tone]}`}>{value}</strong>
    </div>
    {icon && (
      <span className={styles.statIcon} aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
    )}
  </div>
);

/* ---------- Buttons ---------- */
export type ButtonVariant = 'secondary' | 'primary' | 'success' | 'warn' | 'danger';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
}

const BUTTON_VARIANT_CLASS: Record<ButtonVariant, string> = {
  secondary: '',
  primary: styles.btnPrimary,
  success: styles.btnSuccess,
  warn: styles.btnWarn,
  danger: styles.btnDanger,
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}) => (
  <button
    type={type}
    className={`${styles.btn} ${BUTTON_VARIANT_CLASS[variant]} ${size === 'sm' ? styles.btnSm : ''} ${className}`.trim()}
    {...props}
  />
);

/* ---------- Status Badge ---------- */
export type BadgeTone = 'neutral' | 'success' | 'info' | 'warn' | 'danger' | 'accent';

function resolveBadgeTone(status?: string): BadgeTone {
  const s = String(status || '').toUpperCase();
  if (['RESOLVED', 'ACTIVE', 'PUBLISHED', 'APPROVED'].includes(s)) return 'success';
  if (['UNDER_REVIEW', 'NORMAL', 'INFO'].includes(s)) return 'info';
  if (['PENDING', 'HIDDEN', 'REPORTED', 'HIGH'].includes(s)) return 'warn';
  if (['REJECTED', 'DISMISSED', 'REMOVED', 'URGENT', 'SUSPENDED', 'ESCALATED'].includes(s)) {
    return 'danger';
  }
  return 'neutral';
}

const BADGE_TONE_CLASS: Record<BadgeTone, string> = {
  neutral: '',
  success: styles.badgeSuccess,
  info: styles.badgeInfo,
  warn: styles.badgeWarn,
  danger: styles.badgeDanger,
  accent: styles.badgeAccent,
};

export const StatusBadge: React.FC<{
  status?: string;
  label?: string;
  tone?: BadgeTone;
}> = ({ status, label, tone }) => {
  const { t } = useTranslation();
  const normalized = String(status || '').toUpperCase();
  const resolvedTone = tone || resolveBadgeTone(normalized);
  const displayLabel =
    label ||
    t(`moderator.statusLabels.${normalized}`, {
      defaultValue: String(status || '').replace(/_/g, ' '),
    });
  return <span className={`${styles.badge} ${BADGE_TONE_CLASS[resolvedTone]}`}>{displayLabel}</span>;
};

/* ---------- Filter Bar & Form Controls ---------- */
export const FilterBar: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className={styles.filterBar}>{children}</div>
);

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  placeholder,
  ariaLabel,
}) => (
  <div className={styles.searchWrap}>
    <span className={styles.searchIcon} aria-hidden="true">
      <Icon name="Search" size={15} />
    </span>
    <input
      type="search"
      className={`${styles.input} ${styles.searchInput}`}
      placeholder={placeholder}
      aria-label={ariaLabel || placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
);

interface SelectInputProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  children: React.ReactNode;
}

export const SelectInput: React.FC<SelectInputProps> = ({ className = '', children, ...props }) => (
  <select className={`${styles.select} ${className}`.trim()} {...props}>
    {children}
  </select>
);

interface FormFieldProps {
  label: string;
  hint?: string;
  children: React.ReactNode;
}

export const FormField: React.FC<FormFieldProps> = ({ label, hint, children }) => (
  <label className={styles.fieldGroup}>
    <span className={styles.fieldLabel}>{label}</span>
    {children}
    {hint && <span className={styles.fieldHint}>{hint}</span>}
  </label>
);

/* ---------- Pagination ---------- */
interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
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
        {t('moderator.showingRange', {
          start,
          end,
          total,
          defaultValue: `Showing ${start}–${end} of ${total}`,
        })}
      </span>
      <div className={styles.paginationControls}>
        <Button
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label={t('moderator.prev')}
        >
          <Icon name="ChevronLeft" size={14} />
          <span>{t('moderator.prev')}</span>
        </Button>
        <span className={styles.paginationPage}>
          {page} / {totalPages}
        </span>
        <Button
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label={t('moderator.next')}
        >
          <span>{t('moderator.next')}</span>
          <Icon name="ChevronRight" size={14} />
        </Button>
      </div>
    </div>
  );
};

/* ---------- Loading, Empty, Error & Notice States ---------- */
export const LoadingState: React.FC<{ rows?: number }> = ({ rows = 5 }) => {
  const { t } = useTranslation();
  return (
    <div className={styles.skeletonWrap} aria-busy="true" aria-label={t('moderator.loading')}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={styles.skeletonRow} />
      ))}
    </div>
  );
};

export const EmptyState: React.FC<{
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
    {action && <div className={styles.stateAction}>{action}</div>}
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({
  message,
  onRetry,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.errorBanner} role="alert">
      <div className={styles.bannerHead}>
        <Icon name="AlertTriangle" size={17} />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          {t('moderator.retry')}
        </Button>
      )}
    </div>
  );
};

export const NoticeBanner: React.FC<{ message: string; onDismiss?: () => void }> = ({
  message,
  onDismiss,
}) => (
  <div className={styles.noticeBanner} role="status">
    <div className={styles.bannerHead}>
      <Icon name="Check" size={17} />
      <span>{message}</span>
    </div>
    {onDismiss && (
      <button
        type="button"
        className={styles.iconBtn}
        onClick={onDismiss}
        aria-label="Dismiss notification"
      >
        <Icon name="Close" size={14} />
      </button>
    )}
  </div>
);

/* ---------- Confirmation Dialog ---------- */
interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  variant?: 'primary' | 'warn' | 'danger' | 'success';
  requireReason?: boolean;
  reasonValue?: string;
  reasonPlaceholder?: string;
  onReasonChange?: (value: string) => void;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  variant = 'danger',
  requireReason = false,
  reasonValue = '',
  reasonPlaceholder,
  onReasonChange,
  busy = false,
  onCancel,
  onConfirm,
}) => {
  const { t } = useTranslation();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const disabled = busy || (requireReason && reasonValue.trim().length < 3);

  return (
    <div
      className={styles.modalOverlay}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mod-confirm-title"
      >
        <div className={styles.modalHeader}>
          <div>
            <h3 id="mod-confirm-title" className={styles.modalTitle}>
              {title}
            </h3>
            <p className={styles.modalDesc}>{description}</p>
          </div>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t('moderator.close')}
            onClick={onCancel}
            disabled={busy}
          >
            <Icon name="Close" size={16} />
          </button>
        </div>

        {onReasonChange && (
          <FormField
            label={t('moderator.colReason')}
            hint={requireReason ? t('moderator.reasonRequiredHint') : undefined}
          >
            <textarea
              className={styles.textarea}
              placeholder={reasonPlaceholder || t('moderator.reasonPlaceholder')}
              value={reasonValue}
              onChange={(e) => onReasonChange(e.target.value)}
            />
          </FormField>
        )}

        <div className={styles.modalActions}>
          <Button onClick={onCancel} disabled={busy}>
            {t('adminModerators.cancel')}
          </Button>
          <Button variant={variant} onClick={onConfirm} disabled={disabled}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
