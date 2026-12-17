import React, { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import { moderationApi } from '@/api/moderation.api';
import { Icon, type IconName } from '@/components/Icons/Icons';
import styles from './ModeratorLayout.module.css';

export interface ModeratorContextValue {
  role: string;
  permissions: string[];
  hasPermission: (code: string) => boolean;
  isAdmin: boolean;
  loadingPermissions: boolean;
}

interface NavItem {
  to: string;
  label: string;
  labelVi: string;
  icon: IconName;
  permission: string;
  end?: boolean;
}

interface NavGroup {
  title: string;
  titleVi: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Overview',
    titleVi: 'Tổng quan',
    items: [
      { to: '/moderator', label: 'Moderation Overview', labelVi: 'Tổng quan kiểm duyệt', icon: 'Home', permission: 'dashboard.moderation.read', end: true },
      { to: '/moderator/tasks', label: 'My Tasks', labelVi: 'Nhiệm vụ của tôi', icon: 'CheckCheck', permission: 'reports.read' },
      { to: '/moderator/pending', label: 'Pending Reviews', labelVi: 'Chờ duyệt', icon: 'Clock', permission: 'reports.read' },
    ],
  },
  {
    title: 'Content Moderation',
    titleVi: 'Kiểm duyệt nội dung',
    items: [
      { to: '/moderator/tracks', label: 'Track Reviews', labelVi: 'Duyệt bài hát', icon: 'Music', permission: 'tracks.read' },
      { to: '/moderator/reports', label: 'Reported Tracks', labelVi: 'Báo cáo bài hát', icon: 'AlertTriangle', permission: 'reports.read' },
      { to: '/moderator/playlists', label: 'Playlist Reports', labelVi: 'Kiểm duyệt playlist', icon: 'Playlist', permission: 'playlists.read' },
      { to: '/moderator/copyright', label: 'Copyright Claims', labelVi: 'Khiếu nại bản quyền', icon: 'Lock', permission: 'reports.read' },
      { to: '/moderator/artist-verification', label: 'Artist Verification', labelVi: 'Xác minh nghệ sĩ', icon: 'Mic', permission: 'artists.verification.read' },
    ],
  },
  {
    title: 'User Safety',
    titleVi: 'An toàn người dùng',
    items: [
      { to: '/moderator/users', label: 'User Violations', labelVi: 'Vi phạm người dùng', icon: 'Users', permission: 'users.read' },
      { to: '/moderator/suspended', label: 'Suspended Accounts', labelVi: 'Tài khoản bị khóa', icon: 'BellOff', permission: 'users.read' },
    ],
  },
  {
    title: 'Activity',
    titleVi: 'Hoạt động',
    items: [
      { to: '/moderator/history', label: 'My Moderation History', labelVi: 'Lịch sử kiểm duyệt', icon: 'Library', permission: 'audit.moderation.read' },
      { to: '/moderator/analytics', label: 'Moderation Analytics', labelVi: 'Thống kê kiểm duyệt', icon: 'Headphones', permission: 'analytics.moderation.read' },
    ],
  },
];

const WaveMark = () => (
  <svg viewBox="0 0 28 28" focusable="false" aria-hidden="true">
    <rect x="1" y="1" width="26" height="26" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 17v-6M12 20V8M16 18v-8M20 15v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

function getInitialTheme(): 'dark' | 'light' {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'light') return 'light';
  try {
    const saved = localStorage.getItem('resonance_theme') || localStorage.getItem('theme');
    if (saved === 'light') return 'light';
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

const ModeratorLayout: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { profile, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isVi = i18n.language?.startsWith('vi');

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(getInitialTheme);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [role, setRole] = useState<string>(profile?.role || 'moderator');
  const [loadingPermissions, setLoadingPermissions] = useState(true);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let active = true;
    moderationApi
      .getMyPermissions()
      .then((res) => {
        if (!active) return;
        setPermissions(Array.isArray(res.permissions) ? res.permissions : []);
        setRole(res.role || profile?.role || 'moderator');
      })
      .catch(() => {
        if (active) setPermissions([]);
      })
      .finally(() => {
        if (active) setLoadingPermissions(false);
      });
    return () => {
      active = false;
    };
  }, [profile?.role]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('resonance_theme', next);
      localStorage.setItem('theme', next);
    } catch {
      // ignore storage errors
    }
  };

  const isAdmin = role === 'admin';
  const permSet = useMemo(() => new Set(permissions), [permissions]);
  const hasPermission = (code: string) => isAdmin || permSet.has(code);

  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((item) => hasPermission(item.permission)),
      })).filter((g) => g.items.length > 0),
    [isAdmin, permSet],
  );

  const ctxValue: ModeratorContextValue = {
    role,
    permissions,
    hasPermission,
    isAdmin,
    loadingPermissions,
  };

  const handleLogout = async () => {
    await logout();
    navigate('/signin', { replace: true });
  };

  // Compute breadcrumb trail for every Moderator route
  const breadcrumbs = useMemo(() => {
    const p = location.pathname;
    if (p === '/moderator' || p === '/moderator/') {
      return [];
    }
    if (p.startsWith('/moderator/reports/')) {
      return [
        { label: isVi ? 'Báo cáo bài hát' : 'Reported Tracks', to: '/moderator/reports' },
        { label: t('moderator.reportOverline') },
      ];
    }
    if (p.startsWith('/moderator/tracks/')) {
      return [
        { label: isVi ? 'Duyệt bài hát' : 'Track Reviews', to: '/moderator/tracks' },
        { label: t('moderator.trackDetailOverline') },
      ];
    }
    const allItems = NAV_GROUPS.flatMap((g) => g.items);
    const match = allItems.find((item) => item.to === p);
    if (match) {
      return [{ label: isVi ? match.labelVi : match.label }];
    }
    return [{ label: t('moderator.workspaceTitle') }];
  }, [location.pathname, isVi, t]);

  const modInitial = (profile?.username || profile?.name || 'M').charAt(0).toUpperCase();

  return (
    <div className={styles.shell}>
      <a href="#moderator-main" className={styles.skipLink}>
        {t('moderator.skipToMain')}
      </a>

      {mobileOpen && (
        <div
          className={styles.drawerBackdrop}
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`${styles.sidebar} ${collapsed && !mobileOpen ? styles.sidebarCollapsed : ''} ${
          mobileOpen ? styles.sidebarOpen : ''
        }`}
        aria-label="Moderator navigation"
      >
        <div className={styles.brandRow}>
          <Link to="/moderator" className={styles.brand} aria-label="Resonance Moderator home">
            <span className={styles.brandMark}>
              <WaveMark />
            </span>
            {(!collapsed || mobileOpen) && (
              <>
                <span className={styles.brandText}>resonance</span>
                <span className={styles.brandTag}>{t('moderator.badge')}</span>
              </>
            )}
          </Link>
          <button
            type="button"
            className={styles.mobileCloseBtn}
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
          >
            <Icon name="Close" size={16} />
          </button>
        </div>

        <nav className={styles.nav} aria-label="Moderation sections">
          {visibleGroups.map((group) => (
            <div key={group.title} className={styles.navGroup}>
              {(!collapsed || mobileOpen) && (
                <p className={styles.navSectionLabel}>{isVi ? group.titleVi : group.title}</p>
              )}
              {group.items.map((item) => {
                const label = isVi ? item.labelVi : item.label;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    title={collapsed && !mobileOpen ? label : undefined}
                    className={({ isActive }) =>
                      `${styles.navLink} ${isActive ? styles.navLinkActive : ''}`
                    }
                  >
                    <span className={styles.navIcon} aria-hidden="true">
                      <Icon name={item.icon} size={18} />
                    </span>
                    {(!collapsed || mobileOpen) && <span className={styles.navLabel}>{label}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={styles.sidebarFooter}>
          {(!collapsed || mobileOpen) && (
            <div className={styles.profileCard}>
              <span className={styles.avatar} aria-hidden="true">
                {modInitial}
              </span>
              <div className={styles.profileMeta}>
                <span className={styles.profileName}>{profile?.username || 'moderator'}</span>
                <span className={styles.profileRole}>
                  {isAdmin ? t('admin.administrator') : t('admin.common.moderator')}
                </span>
              </div>
            </div>
          )}

          {isAdmin && (
            <Link
              to="/admin"
              className={styles.footerLink}
              title={collapsed && !mobileOpen ? t('moderator.switchToAdmin') : undefined}
            >
              <Icon name="Settings" size={16} />
              {(!collapsed || mobileOpen) && <span>{t('moderator.switchToAdmin')}</span>}
            </Link>
          )}

          <Link
            to="/"
            className={styles.footerLink}
            title={collapsed && !mobileOpen ? t('moderator.backToResonance') : undefined}
          >
            <Icon name="ChevronLeft" size={16} />
            {(!collapsed || mobileOpen) && <span>{t('moderator.backToResonance')}</span>}
          </Link>

          <button
            type="button"
            className={styles.footerBtn}
            onClick={() => i18n.changeLanguage(isVi ? 'en' : 'vi')}
            title={isVi ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
          >
            <Icon name="Settings" size={16} />
            {(!collapsed || mobileOpen) && <span>{isVi ? 'Tiếng Việt (VI)' : 'English (EN)'}</span>}
          </button>

          <button
            type="button"
            className={styles.footerBtn}
            onClick={handleLogout}
            title={collapsed && !mobileOpen ? t('moderator.signOut') : undefined}
          >
            <Icon name="SignIn" size={16} />
            {(!collapsed || mobileOpen) && <span>{t('moderator.signOut')}</span>}
          </button>
        </div>
      </aside>

      <div className={styles.bodyCol}>
        <header className={styles.topbar}>
          <div className={styles.topbarLeft}>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.mobileToggle}`}
              aria-label="Open moderation menu"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <line x1="4" y1="7" x2="20" y2="7" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="17" x2="20" y2="17" />
              </svg>
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.desktopToggle}`}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-pressed={collapsed}
              onClick={() => setCollapsed((c) => !c)}
            >
              <Icon name={collapsed ? 'ChevronRight' : 'ChevronLeft'} size={16} />
            </button>

            <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
              <Link to="/moderator" className={styles.crumbLink}>
                {t('moderator.breadcrumbRoot')}
              </Link>
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={crumb.label + idx}>
                  <span className={styles.crumbSep} aria-hidden="true">/</span>
                  {crumb.to ? (
                    <Link to={crumb.to} className={styles.crumbLink}>
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className={styles.crumbCurrent} aria-current="page">
                      {crumb.label}
                    </span>
                  )}
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className={styles.topbarRight}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? t('moderator.themeLight') : t('moderator.themeDark')}
            >
              <span>{theme === 'dark' ? t('moderator.themeLight') : t('moderator.themeDark')}</span>
            </button>

            <span className={styles.permPill}>
              {profile?.username || 'moderator'} · {t('moderator.permsCount', { count: permissions.length })}
            </span>
          </div>
        </header>

        <main id="moderator-main" className={styles.main}>
          <Outlet context={ctxValue} />
        </main>
      </div>
    </div>
  );
};

export default ModeratorLayout;
