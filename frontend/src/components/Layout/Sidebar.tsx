import { NavLink, Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import type { RootState } from '../../store/store';
import { Icon } from '../Icons/Icons';
import { getCoverUrl, DEFAULT_PLAYLIST_COVER } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import CachedImage from '../common/CachedImage';
import styles from './Sidebar.module.css';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { useCatalogue } from '../../hooks/useCatalogue';
import MessageNotificationsMenu from './MessageNotificationsMenu';

const WaveMark = () => (
  <svg viewBox="0 0 28 28" focusable="false" aria-hidden="true">
    <rect x="1" y="1" width="26" height="26" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 17v-6M12 20V8M16 18v-8M20 15v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

interface SidebarProps {
  onNavigate?: () => void;
  onCloseDrawer?: () => void;
}

const Sidebar = ({ onNavigate, onCloseDrawer }: SidebarProps) => {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const currentUserId = profile?.userId || (profile as any)?.id || null;
  const likedSongIds = useSelector((state: RootState) => state.ui.likedSongIds);
  const totalUnreadMessages = useSelector(
    (state: RootState) => state.messaging.totalUnreadCount,
  );
  const { playlists: dbPlaylists } = useCatalogue();

  const ownPlaylists = dbPlaylists.filter(
    (playlist) => Boolean(currentUserId) && playlist.ownerId === currentUserId,
  );
  const libraryCount = ownPlaylists.length + 1;

  const navItemClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.navItem} ${isActive ? styles.active : ''}`;

  return (
    <aside className={styles.sidebar}>
      <div className={styles.topRow}>
        <Link to="/" className={styles.brand} aria-label="Resonance — home" onClick={onNavigate}>
          <span className={styles.brandMark}>
            <WaveMark />
          </span>
          <span className={styles.brandText}>resonance</span>
          <span className={styles.brandTag}>beta</span>
        </Link>
        <div className={styles.topActions}>
          <MessageNotificationsMenu onNavigate={onNavigate} />
          {onCloseDrawer && (
            <button
              type="button"
              className={styles.mobileCloseBtn}
              onClick={onCloseDrawer}
              aria-label="Close navigation menu"
            >
              <Icon name="Close" size={20} />
            </button>
          )}
        </div>
      </div>

      <nav className={styles.navBox} aria-label="Primary">
        <ul className={styles.navList}>
          <li>
            <NavLink to="/" end className={navItemClass} onClick={onNavigate}>
              <Icon name="Home" size={20} />
              <span>{t('common.home')}</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/search" className={navItemClass} onClick={onNavigate}>
              <Icon name="Search" size={20} />
              <span>{t('common.search')}</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/library" className={navItemClass} onClick={onNavigate}>
              <Icon name="Library" size={20} />
              <span>{t('common.library')}</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/messages" className={navItemClass} onClick={onNavigate}>
              <Icon name="Message" size={20} />
              <span>{t('common.messages', { defaultValue: 'Messages' })}</span>
              {totalUnreadMessages > 0 && (
                <span
                  style={{
                    marginLeft: 'auto',
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '1px 7px',
                    borderRadius: 999,
                    background: 'var(--accent-primary)',
                    color: 'var(--accent-ink)',
                  }}
                >
                  {totalUnreadMessages > 99 ? '99+' : totalUnreadMessages}
                </span>
              )}
            </NavLink>
          </li>
          <li>
            <NavLink to="/premium" className={navItemClass} onClick={onNavigate}>
              <Icon name="Headphones" size={20} />
              <span>{t('premium.navPremium')}</span>
              {(profile as any)?.isPremium && (
                <span
                  style={{
                    marginLeft: 'auto',
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 999,
                    background: 'var(--accent-muted)',
                    color: 'var(--accent-primary)',
                  }}
                >
                  PRO
                </span>
              )}
            </NavLink>
          </li>
          <li>
            <NavLink to="/subscription" className={navItemClass} onClick={onNavigate}>
              <Icon name="User" size={20} />
              <span>{t('premium.navSubscription')}</span>
            </NavLink>
          </li>
          {profile?.username && (
            <li className={styles.mobileOnlyItem}>
              <NavLink
                to={`/profile/${encodeURIComponent(profile.username)}`}
                className={navItemClass}
                onClick={onNavigate}
              >
                <Icon name="User" size={20} />
                <span>{t('common.profile')}</span>
              </NavLink>
            </li>
          )}
          <li className={styles.mobileOnlyItem}>
            <NavLink to="/settings" className={navItemClass} onClick={onNavigate}>
              <Icon name="Settings" size={20} />
              <span>{t('common.settings')}</span>
            </NavLink>
          </li>
          {profile?.role === 'artist' && (
            <>
              <li>
                <NavLink to="/artist/analytics" className={navItemClass} onClick={onNavigate}>
                  <Icon name="Headphones" size={20} />
                  <span>{t('common.artistDashboard', { defaultValue: 'Artist Analytics' })}</span>
                </NavLink>
              </li>
              <li>
                <NavLink to="/artist/studio" className={navItemClass} onClick={onNavigate}>
                  <Icon name="Mic" size={20} />
                  <span>{t('common.artistStudio')}</span>
                </NavLink>
              </li>
            </>
          )}
          {profile?.role === 'listener' && (
            <li>
              <NavLink to="/become-artist" className={navItemClass} onClick={onNavigate}>
                <Icon name="Mic" size={20} />
                <span>{t('common.becomeArtist')}</span>
              </NavLink>
            </li>
          )}
          {profile?.role === 'admin' && (
            <li>
              <NavLink to="/admin" className={navItemClass} onClick={onNavigate}>
                <Icon name="Settings" size={20} />
                <span>{t('common.adminPanel')}</span>
              </NavLink>
            </li>
          )}
          {profile?.role === 'moderator' && (
            <li>
              <NavLink to="/moderator" className={navItemClass} onClick={onNavigate}>
                <Icon name="AlertTriangle" size={20} />
                <span>{t('common.moderationCenter', { defaultValue: 'Moderation Center' })}</span>
              </NavLink>
            </li>
          )}
        </ul>
      </nav>

      <div className={styles.libraryBox}>
        <header className={styles.libraryHeader}>
          <Link to="/library" className={styles.libraryTitle} onClick={onNavigate}>
            {t('common.library')}
          </Link>
          <span className={styles.libraryCount} aria-label={`${libraryCount} items`}>
            {String(libraryCount).padStart(2, '0')}
          </span>
        </header>

        <nav className={styles.playlistList} aria-label={t('common.library')}>
          <Link to="/library/liked" className={styles.playlistItem} onClick={onNavigate}>
            <span className={`${styles.playlistCover} ${styles.likedSongsCover}`}>
              <Icon name="Heart" size={18} />
            </span>
            <span className={styles.playlistInfo}>
              <span className={styles.playlistName}>{t('common.likedSongs')}</span>
              <span className={styles.playlistMeta}>
                {t('common.playlists')} · {likedSongIds.length} {t('common.songs')}
              </span>
            </span>
          </Link>

          {ownPlaylists.length > 0 && (
            <p className={styles.listLabel}>{t('library.playlists')}</p>
          )}

          {ownPlaylists.slice(0, 8).map((current) => {
            const coverUrl = current.cover || DEFAULT_PLAYLIST_COVER;

            return (
              <Link
                key={current.id}
                to={`/playlist/${current.id}`}
                className={styles.playlistItem}
                onClick={onNavigate}
              >
                <span className={styles.playlistCover}>
                  <CachedImage
                    src={getCoverUrl(coverUrl)}
                    fallbackSrc={fallbackArtwork(current.id)}
                    alt=""
                    fallbackIcon="Playlist"
                    iconSize={18}
                    width={34}
                    height={34}
                    sizes="34px"
                  />
                </span>
                <span className={styles.playlistInfo}>
                  <span className={styles.playlistName}>{current.name}</span>
                  <span className={styles.playlistMeta}>{current.owner}</span>
                </span>
              </Link>
            );
          })}
        </nav>

        <Link to="/search" className={styles.exploreLink} onClick={onNavigate}>
          <span>{t('home.exploreCatalogue')}</span>
          <Icon name="ArrowUpRight" size={16} />
        </Link>
      </div>
    </aside>
  );
};

export default Sidebar;
