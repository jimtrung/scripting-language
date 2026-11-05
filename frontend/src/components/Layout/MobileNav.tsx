import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '../Icons/Icons';
import { useAuth } from '../../hooks/useAuth';
import styles from './MobileNav.module.css';

/**
 * Small-screen navigation. The desktop sidebar collapses at 900px, so this
 * becomes the only persistent navigation — it is never hidden behind the player.
 */
const MobileNav = () => {
  const { t } = useTranslation();
  const { profile } = useAuth();

  const destination = profile?.username ? `/profile/${profile.username}` : '/settings';
  const itemClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.item} ${isActive ? styles.active : ''}`;

  return (
    <nav className={styles.nav} aria-label="Mobile navigation">
      <NavLink to="/" end className={itemClass}>
        <Icon name="Home" size={22} />
        <span>{t('common.home')}</span>
      </NavLink>
      <NavLink to="/search" className={itemClass}>
        <Icon name="Search" size={22} />
        <span>{t('common.search')}</span>
      </NavLink>
      <NavLink to="/library" className={itemClass}>
        <Icon name="Library" size={22} />
        <span>{t('common.library')}</span>
      </NavLink>
      <NavLink to={destination} className={itemClass}>
        <Icon name="User" size={22} />
        <span>{t('common.profile')}</span>
      </NavLink>
    </nav>
  );
};

export default MobileNav;
