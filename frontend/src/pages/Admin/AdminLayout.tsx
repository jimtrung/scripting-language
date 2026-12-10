import { NavLink, Outlet, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icons/Icons';
import styles from './AdminLayout.module.css';

const WaveMark = () => (
  <svg viewBox="0 0 28 28" focusable="false" aria-hidden="true">
    <rect x="1" y="1" width="26" height="26" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 17v-6M12 20V8M16 18v-8M20 15v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const AdminLayout = () => {
  const { t } = useTranslation();

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.navLink} ${isActive ? styles.navLinkActive : ''}`;

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <Link to="/admin" className={styles.brand} aria-label="Resonance — Admin">
          <span className={styles.brandMark}>
            <WaveMark />
          </span>
          <span className={styles.brandText}>resonance</span>
          <span className={styles.brandTag}>admin</span>
        </Link>

        <p className={styles.navSectionLabel}>{t('common.adminPanel')}</p>

        <nav className={styles.nav} aria-label="Admin navigation">
          <NavLink to="/admin" end className={linkClass}>
            <Icon name="Home" size={18} />
            <span>{t('common.dashboard')}</span>
          </NavLink>
          <NavLink to="/admin/users" className={linkClass}>
            <Icon name="Users" size={18} />
            <span>{t('common.manageUsers')}</span>
          </NavLink>
          <NavLink to="/admin/artists" className={linkClass}>
            <Icon name="Mic" size={18} />
            <span>{t('common.manageArtists')}</span>
          </NavLink>
          <NavLink to="/admin/music" className={linkClass}>
            <Icon name="Music" size={18} />
            <span>{t('common.manageMusic')}</span>
          </NavLink>
          <NavLink to="/admin/moderation" className={linkClass}>
            <Icon name="AlertTriangle" size={18} />
            <span>Moderation</span>
          </NavLink>
          <NavLink to="/admin/premium" className={linkClass}>
            <Icon name="Headphones" size={18} />
            <span>Premium & Payments</span>
          </NavLink>
        </nav>

        <div className={styles.sidebarFooter}>
          <Link to="/" className={styles.backLink}>
            <Icon name="ChevronLeft" size={16} />
            <span>{t('common.backToSite')}</span>
          </Link>
        </div>
      </aside>

      <main className={styles.main}>
        <div className={styles.content}>
          <Outlet />
        </div>
      </main>
    </div>
  );
};

export default AdminLayout;
