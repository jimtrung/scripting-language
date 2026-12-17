import React from 'react';
import { NavLink } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import { Icon } from '../Icons/Icons';
import styles from './MobileNav.module.css';

interface MobileNavProps {
  menuOpen?: boolean;
  onToggleMenu?: () => void;
}

export const MobileNav: React.FC<MobileNavProps> = ({ menuOpen = false, onToggleMenu }) => {
  const { t } = useTranslation();
  const totalUnreadCount = useSelector((state: RootState) => state.messaging.totalUnreadCount);

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.navLink} ${isActive ? styles.active : ''}`;

  return (
    <nav className={styles.mobileNav} aria-label="Mobile navigation">
      <NavLink to="/" end className={linkClass}>
        <Icon name="Home" size={20} />
        <span>{t('common.home')}</span>
      </NavLink>
      <NavLink to="/search" className={linkClass}>
        <Icon name="Search" size={20} />
        <span>{t('common.search')}</span>
      </NavLink>
      <NavLink to="/messages" className={linkClass}>
        <span className={styles.iconBadgeWrap}>
          <Icon name="Message" size={20} />
          {totalUnreadCount > 0 && (
            <span className={styles.badge}>
              {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
            </span>
          )}
        </span>
        <span>{t('common.messages', { defaultValue: 'Messages' })}</span>
      </NavLink>
      <NavLink to="/library" className={linkClass}>
        <Icon name="Library" size={20} />
        <span>{t('common.library')}</span>
      </NavLink>
      <button
        type="button"
        className={`${styles.navLink} ${menuOpen ? styles.active : ''}`}
        onClick={onToggleMenu}
        aria-label={t('common.menu', { defaultValue: 'Menu' })}
        aria-expanded={menuOpen}
      >
        <Icon name="Menu" size={20} />
        <span>{t('common.menu', { defaultValue: 'Menu' })}</span>
      </button>
    </nav>
  );
};

export default MobileNav;
