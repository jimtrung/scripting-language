import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../../components/Icons/Icons';
import { useAuth } from '../../hooks/useAuth';
import { AdminToastProvider } from './components/AdminToast';
import styles from './AdminLayout.module.css';

const WaveMark = () => (
  <svg viewBox="0 0 28 28" focusable="false" aria-hidden="true">
    <rect x="1" y="1" width="26" height="26" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 17v-6M12 20V8M16 18v-8M20 15v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

interface NavItemDef {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
}

interface NavGroupDef {
  title: string;
  items: NavItemDef[];
}

const ROUTE_TITLES: Record<string, string> = {
  '/admin': 'Dashboard Overview',
  '/admin/analytics': 'Platform Analytics',
  '/admin/users': 'Users & Administrators',
  '/admin/moderators': 'Moderators & RBAC',
  '/admin/artists': 'Artists Directory',
  '/admin/artist-applications': 'Artist Applications',
  '/admin/music': 'Tracks & Analytics',
  '/admin/music-reports': 'Music Reports & Moderation',
  '/admin/playlists': 'Playlists & Analytics',
  '/admin/premium': 'Premium & Payments',
  '/admin/discounts': 'Discount Codes',
  '/admin/backups': 'Database Backups',
  '/admin/audit-logs': 'Audit Logs',
};

const AdminLayoutShell = () => {
  const { t, i18n } = useTranslation();
  const { user, profile, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isModeratorOnly = profile?.role === 'moderator';

  const routeTitleKeys: Record<string, string> = {
    '/admin': 'admin.routes.overview',
    '/admin/analytics': 'admin.routes.analytics',
    '/admin/users': 'admin.routes.users',
    '/admin/artists': 'admin.routes.artists',
    '/admin/artist-applications': 'admin.routes.artistApplications',
    '/admin/music': 'admin.routes.music',
    '/admin/music-reports': 'admin.routes.musicReports',
    '/admin/playlists': 'admin.routes.playlists',
    '/admin/premium': 'admin.routes.premium',
    '/admin/discounts': 'admin.routes.discounts',
    '/admin/backups': 'admin.routes.backups',
    '/admin/audit-logs': 'admin.routes.auditLogs',
  };

  const navGroups: NavGroupDef[] = isModeratorOnly
    ? [
        {
          title: t('admin.groups.catalogTrust'),
          items: [
            { to: '/admin/artist-applications', label: t('admin.nav.applications'), icon: 'Mic' },
            { to: '/admin/music-reports', label: t('admin.nav.musicReports'), icon: 'AlertTriangle' },
          ],
        },
      ]
    : [
        {
          title: t('admin.groups.overview'),
          items: [
            { to: '/admin', label: t('common.dashboard'), icon: 'Home', end: true },
            { to: '/admin/analytics', label: t('admin.nav.analytics'), icon: 'Headphones' },
          ],
        },
        {
          title: t('admin.groups.directory'),
          items: [
            { to: '/admin/users', label: t('common.manageUsers'), icon: 'Users' },
            { to: '/admin/moderators', label: t('admin.nav.moderators', { defaultValue: 'Moderators & RBAC' }), icon: 'Lock' },
            { to: '/admin/artists', label: t('common.manageArtists'), icon: 'Mic' },
            { to: '/admin/artist-applications', label: t('admin.nav.applications'), icon: 'Check' },
          ],
        },
        {
          title: t('admin.groups.catalogTrust'),
          items: [
            { to: '/admin/music', label: t('common.manageMusic'), icon: 'Music' },
            { to: '/admin/music-reports', label: t('admin.nav.musicReports'), icon: 'AlertTriangle' },
            { to: '/admin/playlists', label: t('admin.nav.playlists'), icon: 'Playlist' },
          ],
        },
        {
          title: t('admin.groups.monetizationSecurity'),
          items: [
            { to: '/admin/premium', label: t('admin.nav.premium'), icon: 'Headphones' },
            { to: '/admin/discounts', label: t('admin.nav.discounts', { defaultValue: 'Discounts' }), icon: 'Check' },
            { to: '/admin/backups', label: t('admin.nav.backups'), icon: 'Lock' },
            { to: '/admin/audit-logs', label: t('admin.nav.auditLogs'), icon: 'Settings' },
          ],
        },
      ];

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
    setProfileMenuOpen(false);
  }, [location.pathname]);

  // Close profile dropdown on outside click or Escape
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate('/signin', { replace: true });
  };

  const currentTitle = routeTitleKeys[location.pathname]
    ? t(routeTitleKeys[location.pathname])
    : ROUTE_TITLES[location.pathname] || 'Admin';
  const isOverview = location.pathname === '/admin';
  const adminInitial = (profile?.username || profile?.name || 'A').charAt(0).toUpperCase();

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.navLink} ${isActive ? styles.navLinkActive : ''}`;

  return (
    <div className={styles.shell}>
      <a href="#admin-main" className={styles.skipLink}>
        {t('admin.skipToMain')}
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
          mobileOpen ? styles.sidebarMobileOpen : ''
        }`}
        aria-label="Admin sidebar"
      >
        <div className={styles.brandRow}>
          <Link to="/admin" className={styles.brand} aria-label="Resonance Admin home">
            <span className={styles.brandMark}>
              <WaveMark />
            </span>
            {(!collapsed || mobileOpen) && (
              <>
                <span className={styles.brandText}>resonance</span>
                <span className={styles.brandTag}>{isModeratorOnly ? 'mod' : 'admin'}</span>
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

        <nav className={styles.nav} aria-label="Admin sections">
          {navGroups.map((group) => (
            <div key={group.title} className={styles.navGroup}>
              {(!collapsed || mobileOpen) && <p className={styles.navSectionLabel}>{group.title}</p>}
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={linkClass}
                  title={collapsed && !mobileOpen ? item.label : undefined}
                >
                  <span className={styles.navIcon} aria-hidden="true">
                    <Icon name={item.icon} size={18} />
                  </span>
                  {(!collapsed || mobileOpen) && <span className={styles.navLabel}>{item.label}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className={styles.sidebarFooter}>
          {(!collapsed || mobileOpen) && (
            <div className={styles.adminProfileCard}>
              <span className={styles.avatar} aria-hidden="true">
                {adminInitial}
              </span>
              <div className={styles.adminProfileMeta}>
                <span className={styles.adminProfileName}>{profile?.username || 'admin'}</span>
                <span className={styles.adminProfileRole}>
                  {isModeratorOnly ? t('admin.common.moderator') : t('admin.administrator')}
                </span>
              </div>
            </div>
          )}

          <Link
            to="/"
            className={styles.footerLink}
            title={collapsed && !mobileOpen ? t('common.backToSite') : undefined}
          >
            <Icon name="ChevronLeft" size={16} />
            {(!collapsed || mobileOpen) && <span>{t('common.backToSite')}</span>}
          </Link>

          <button
            type="button"
            className={styles.footerBtn}
            onClick={() => i18n.changeLanguage(i18n.language === 'vi' ? 'en' : 'vi')}
            title={i18n.language === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
          >
            <Icon name="Settings" size={16} />
            {(!collapsed || mobileOpen) && <span>{i18n.language === 'vi' ? 'Tiếng Việt (VI)' : 'English (EN)'}</span>}
          </button>

          <button
            type="button"
            className={styles.footerBtn}
            onClick={handleLogout}
            title={collapsed && !mobileOpen ? t('common.logout') : undefined}
          >
            <Icon name="SignIn" size={16} />
            {(!collapsed || mobileOpen) && <span>{t('common.logout')}</span>}
          </button>
        </div>
      </aside>

      <div className={styles.bodyCol}>
        <header className={styles.topbar}>
          <div className={styles.topbarLeft}>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.mobileToggle}`}
              aria-label="Open navigation menu"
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
              <Link to="/admin" className={styles.crumbLink}>
                {t('admin.common.admin')}
              </Link>
              {!isOverview && (
                <>
                  <span className={styles.crumbSep} aria-hidden="true">/</span>
                  <span className={styles.crumbCurrent} aria-current="page">
                    {currentTitle}
                  </span>
                </>
              )}
            </nav>
          </div>

          <div className={styles.topbarRight} ref={menuRef}>
            <Link to="/" className={styles.btn} aria-label={t('admin.layout.viewStorefront')}>
              <span className={styles.storefrontLabel}>{t('admin.layout.viewStorefront')}</span>
              <Icon name="ArrowUpRight" size={14} />
            </Link>

            <button
              type="button"
              className={styles.profileTrigger}
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              onClick={() => setProfileMenuOpen((v) => !v)}
            >
              <span className={styles.avatarSm} aria-hidden="true">
                {adminInitial}
              </span>
              <span className={styles.profileTriggerName}>{profile?.username || 'admin'}</span>
              <Icon name="ChevronDown" size={14} />
            </button>

            {profileMenuOpen && (
              <div className={styles.dropdownMenu} role="menu">
                <div className={styles.dropdownHeader}>
                  <strong>{profile?.username || 'admin'}</strong>
                  <span>{user?.email || t('admin.administrator')}</span>
                </div>
                <Link to="/profile/me" className={styles.dropdownItem} role="menuitem">
                  <Icon name="User" size={15} />
                  <span>{t('admin.layout.myProfile')}</span>
                </Link>
                <Link to="/settings" className={styles.dropdownItem} role="menuitem">
                  <Icon name="Settings" size={15} />
                  <span>{t('admin.layout.accountSettings')}</span>
                </Link>
                <div className={styles.dropdownDivider} />
                <button
                  type="button"
                  className={`${styles.dropdownItem} ${styles.dropdownDanger}`}
                  role="menuitem"
                  onClick={handleLogout}
                >
                  <Icon name="SignIn" size={15} />
                  <span>{t('common.logout')}</span>
                </button>
              </div>
            )}
          </div>
        </header>

        <main id="admin-main" className={styles.main}>
          <div className={styles.content}>
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
};

const AdminLayout = () => (
  <AdminToastProvider>
    <AdminLayoutShell />
  </AdminToastProvider>
);

export default AdminLayout;
