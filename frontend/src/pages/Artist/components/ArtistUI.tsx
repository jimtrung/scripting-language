import React from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '@/components/Icons/Icons';
import styles from './ArtistUI.module.css';

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

const WORKSPACE_LINKS: Array<{ to: string; icon: IconName; labelKey: string; fallback: string; end?: boolean }> = [
  { to: '/artist/studio', icon: 'Mic', labelKey: 'artistWorkspace.studio', fallback: 'Artist Studio', end: true },
  { to: '/artist/analytics', icon: 'Headphones', labelKey: 'artistWorkspace.analytics', fallback: 'Analytics' },
];

/** Workspace switcher shared by every Artist route (Studio + Analytics). */
export const ArtistWorkspaceNav: React.FC = () => {
  const { t } = useTranslation();
  return (
    <nav className={styles.workspaceNav} aria-label={t('artistWorkspace.navAria', { defaultValue: 'Artist workspace' })}>
      {WORKSPACE_LINKS.map((l) => (
        <NavLink
          key={l.to}
          to={l.to}
          end={l.end}
          className={({ isActive }) =>
            `${styles.workspaceLink} ${isActive ? styles.workspaceLinkActive : ''}`
          }
        >
          <Icon name={l.icon} size={14} />
          <span>{t(l.labelKey, { defaultValue: l.fallback })}</span>
        </NavLink>
      ))}
    </nav>
  );
};

/** Single page shell for every Artist route: width, padding, rhythm, workspace nav. */
export const ArtistLayout: React.FC<{ children: React.ReactNode; showWorkspaceNav?: boolean }> = ({
  children,
  showWorkspaceNav = true,
}) => (
  <div className={styles.page}>
    {showWorkspaceNav && <ArtistWorkspaceNav />}
    {children}
  </div>
);

export const PageHeader: React.FC<{
  overline?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  leading?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ overline, title, description, leading, meta, actions }) => (
  <header className={styles.header}>
    <div className={styles.headerMain}>
      {leading}
      <div style={{ minWidth: 0 }}>
        {overline && <span className={styles.overline}>{overline}</span>}
        <h1 className={styles.title}>{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        {meta && <div className={styles.headerMeta}>{meta}</div>}
      </div>
    </div>
    {actions && <div className={styles.headerActions}>{actions}</div>}
  </header>
);

/** Section tab bar. Items render as NavLinks (when `to`) or buttons. */
export interface SectionTab {
  id: string;
  label: React.ReactNode;
  icon?: IconName;
  to?: string;
  end?: boolean;
}

export const SectionTabs: React.FC<{
  tabs: SectionTab[];
  activeId?: string;
  onSelect?: (id: string) => void;
  ariaLabel: string;
  trailing?: React.ReactNode;
}> = ({ tabs, activeId, onSelect, ariaLabel, trailing }) => (
  <div className={styles.tabBar}>
    <nav className={styles.tabs} aria-label={ariaLabel}>
      {tabs.map((tab) => {
        const content = (
          <>
            {tab.icon && <Icon name={tab.icon} size={16} />}
            <span>{tab.label}</span>
          </>
        );
        if (tab.to) {
          return (
            <NavLink
              key={tab.id}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `${styles.tab} ${isActive || activeId === tab.id ? styles.tabActive : ''}`
              }
            >
              {content}
            </NavLink>
          );
        }
        const active = activeId === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-pressed={active}
            className={`${styles.tab} ${active ? styles.tabActive : ''}`}
            onClick={() => onSelect?.(tab.id)}
          >
            {content}
          </button>
        );
      })}
    </nav>
    {trailing}
  </div>
);

/* ------------------------------------------------------------------ */
/* Cards                                                               */
/* ------------------------------------------------------------------ */

export const SectionCard: React.FC<{
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  as?: 'section' | 'div';
  headingLevel?: 'h2' | 'h3';
}> = ({ title, description, actions, children, className, as = 'section', headingLevel = 'h2' }) => {
  const Tag = as;
  const Heading = headingLevel;
  return (
    <Tag className={`${styles.card} ${className || ''}`}>
      {(title || actions) && (
        <div className={styles.cardHeader}>
          <div style={{ minWidth: 0 }}>
            {title && <Heading className={styles.cardTitle}>{title}</Heading>}
            {description && <p className={styles.cardDescription}>{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </Tag>
  );
};

/** Card wrapper for every analytics visualization (consistent padding, title, min height). */
export const ChartContainer: React.FC<{
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, description, actions, children }) => (
  <SectionCard title={title} description={description} actions={actions} headingLevel="h3">
    <div className={styles.chartBody}>{children}</div>
  </SectionCard>
);

export const CardGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className={styles.grid2}>{children}</div>
);

export const StatGrid: React.FC<{ children: React.ReactNode; ariaLabel?: string }> = ({
  children,
  ariaLabel,
}) => (
  <section className={styles.statGrid} aria-label={ariaLabel}>
    {children}
  </section>
);

/**
 * Trend pill. `polarity` decides whether an increase is good (streams, likes)
 * or bad (skips, violations) so semantic colors are never assumed.
 */
export type TrendPolarity = 'higher-is-better' | 'lower-is-better' | 'neutral';

export const TrendIndicator: React.FC<{
  changePercent?: number | null;
  hasComparison?: boolean;
  polarity?: TrendPolarity;
  comparisonLabel?: string;
}> = ({ changePercent, hasComparison = true, polarity = 'higher-is-better', comparisonLabel }) => {
  const { t } = useTranslation();
  if (!hasComparison || changePercent === null || changePercent === undefined) {
    return (
      <span className={styles.trend}>
        {t('artistWorkspace.noBaseline', { defaultValue: 'No prior baseline' })}
      </span>
    );
  }
  const direction = changePercent > 0 ? 'up' : changePercent < 0 ? 'down' : 'flat';
  let tone = '';
  if (direction !== 'flat' && polarity !== 'neutral') {
    const good = (direction === 'up') === (polarity === 'higher-is-better');
    tone = good ? styles.trendGood : styles.trendBad;
  }
  const arrow = direction === 'up' ? '▲' : direction === 'down' ? '▼' : '•';
  const sign = changePercent > 0 ? '+' : '';
  const label = comparisonLabel || t('artistWorkspace.vsPrevious', { defaultValue: 'vs previous period' });
  return (
    <span
      className={`${styles.trend} ${tone}`}
      title={`${sign}${changePercent.toFixed(1)}% ${label}`}
      aria-label={`${sign}${changePercent.toFixed(1)}% ${label}`}
    >
      <span aria-hidden="true">{arrow}</span>
      {sign}
      {changePercent.toFixed(1)}%
    </span>
  );
};

export const StatCard: React.FC<{
  label: React.ReactNode;
  value: React.ReactNode;
  caption?: React.ReactNode;
  icon?: IconName;
  tooltip?: string;
  trend?: React.ReactNode;
}> = ({ label, value, caption, icon, tooltip, trend }) => (
  <article className={styles.statCard}>
    <div className={styles.statHead}>
      <span className={styles.statLabel}>
        {label}
        {tooltip && (
          <span className={styles.infoTip} title={tooltip} aria-label={tooltip} role="img">
            i
          </span>
        )}
      </span>
      {icon && (
        <span className={styles.statIcon} aria-hidden="true">
          <Icon name={icon} size={16} />
        </span>
      )}
    </div>
    <strong className={styles.statValue}>{value}</strong>
    {(caption || trend) && (
      <div className={styles.statFoot}>
        <span>{caption}</span>
        {trend}
      </div>
    )}
  </article>
);

/* ------------------------------------------------------------------ */
/* Badges & states                                                     */
/* ------------------------------------------------------------------ */

export type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

const TONE_CLASS: Record<StatusTone, string> = {
  neutral: '',
  success: styles.badgeSuccess,
  warning: styles.badgeWarning,
  danger: styles.badgeDanger,
  info: styles.badgeInfo,
  accent: styles.badgeAccent,
};

export const StatusBadge: React.FC<{ tone?: StatusTone; children: React.ReactNode; icon?: IconName }> = ({
  tone = 'neutral',
  children,
  icon,
}) => (
  <span className={`${styles.badge} ${TONE_CLASS[tone]}`}>
    {icon && <Icon name={icon} size={12} />}
    {children}
  </span>
);

export const EmptyState: React.FC<{
  icon?: IconName;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}> = ({ icon = 'Music', title, description, action }) => (
  <div className={styles.empty}>
    <span className={styles.emptyIcon} aria-hidden="true">
      <Icon name={icon} size={18} />
    </span>
    <h3 className={styles.emptyTitle}>{title}</h3>
    {description && <p className={styles.emptyDesc}>{description}</p>}
    {action}
  </div>
);

export const LoadingState: React.FC<{ cards?: number; withBlock?: boolean; label?: string }> = ({
  cards = 4,
  withBlock = true,
  label = 'Loading',
}) => (
  <div className={styles.skeletonGrid} aria-busy="true" aria-label={label}>
    {Array.from({ length: cards }).map((_, i) => (
      <div key={i} className={styles.skeleton} />
    ))}
    {withBlock && <div className={styles.skeletonBlock} />}
  </div>
);

export const ErrorState: React.FC<{ message: React.ReactNode; onRetry?: () => void }> = ({
  message,
  onRetry,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.error} role="alert">
      <span className={styles.stateMsg}>
        <Icon name="AlertTriangle" size={16} />
        <span>{message}</span>
      </span>
      {onRetry && (
        <button type="button" className={styles.btn} onClick={onRetry}>
          {t('admin.retry', { defaultValue: 'Retry' })}
        </button>
      )}
    </div>
  );
};

export const SuccessNotice: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className={styles.success} role="status">
    <span className={styles.stateMsg}>
      <Icon name="Check" size={16} />
      <span>{children}</span>
    </span>
  </div>
);

