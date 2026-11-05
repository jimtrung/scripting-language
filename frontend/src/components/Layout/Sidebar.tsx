import { NavLink, Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import type { RootState } from '../../store/store';
import { Icon } from '../Icons/Icons';
import { getCoverUrl, DEFAULT_PLAYLIST_COVER } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import CachedImage from '../common/CachedImage';
import styles from './Sidebar.module.css';
import { useEffect, useState } from 'react';
import { playlistApi, mapPlaylistDTOToPlaylist } from '../../api/playlist.api';
import type { Playlist } from '../../types';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { demoPlaylists } from '../../data/dashboardFallback';

const WaveMark = () => (
  <svg viewBox="0 0 28 28" focusable="false" aria-hidden="true">
    <rect x="1" y="1" width="26" height="26" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 17v-6M12 20V8M16 18v-8M20 15v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const Sidebar = () => {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const userPlaylists = useSelector((state: RootState) => state.ui.userPlaylists);
  const likedSongIds = useSelector((state: RootState) => state.ui.likedSongIds);
  const [dbPlaylists, setDbPlaylists] = useState<Playlist[]>([]);

  useEffect(() => {
    playlistApi
      .getAll()
      .then((dtos) => setDbPlaylists(dtos.map(mapPlaylistDTOToPlaylist)))
      .catch(() => setDbPlaylists([]));
  }, []);

  const editorialPlaylists = dbPlaylists.length > 0 ? dbPlaylists : demoPlaylists;
  const libraryCount = userPlaylists.length + editorialPlaylists.length + 1;

  const navItemClass = ({ isActive }: { isActive: boolean }) =>
    `${styles.navItem} ${isActive ? styles.active : ''}`;

  return (
    <aside className={styles.sidebar}>
      <Link to="/" className={styles.brand} aria-label="Resonance — home">
        <span className={styles.brandMark}>
          <WaveMark />
        </span>
        <span className={styles.brandText}>resonance</span>
        <span className={styles.brandTag}>beta</span>
      </Link>

      <nav className={styles.navBox} aria-label="Primary">
        <ul className={styles.navList}>
          <li>
            <NavLink to="/" end className={navItemClass}>
              <Icon name="Home" size={20} />
              <span>{t('common.home')}</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/search" className={navItemClass}>
              <Icon name="Search" size={20} />
              <span>{t('common.search')}</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/library" className={navItemClass}>
              <Icon name="Library" size={20} />
              <span>{t('common.library')}</span>
            </NavLink>
          </li>
          {profile?.role === 'admin' && (
            <li>
              <NavLink to="/admin" className={navItemClass}>
                <Icon name="Settings" size={20} />
                <span>{t('common.adminPanel')}</span>
              </NavLink>
            </li>
          )}
        </ul>
      </nav>

      <div className={styles.libraryBox}>
        <header className={styles.libraryHeader}>
          <Link to="/library" className={styles.libraryTitle}>
            {t('common.library')}
          </Link>
          <span className={styles.libraryCount} aria-label={`${libraryCount} items`}>
            {String(libraryCount).padStart(2, '0')}
          </span>
        </header>

        <nav className={styles.playlistList} aria-label={t('common.library')}>
          <Link to="/library/liked" className={styles.playlistItem}>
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

          {userPlaylists.map((current) => (
            <Link key={current.id} to={`/playlist/${current.id}`} className={styles.playlistItem}>
              <span className={styles.playlistCover}>
                <Icon name="Playlist" size={18} />
              </span>
              <span className={styles.playlistInfo}>
                <span className={styles.playlistName}>{current.name}</span>
                <span className={styles.playlistMeta}>
                  {current.trackIds.length} {t('home.tracks')}
                </span>
              </span>
            </Link>
          ))}

          <p className={styles.listLabel}>{t('home.featured')}</p>

          {editorialPlaylists.slice(0, 5).map((current) => {
            const coverUrl = current.cover || DEFAULT_PLAYLIST_COVER;

            return (
              <Link key={current.id} to={`/playlist/${current.id}`} className={styles.playlistItem}>
                <span className={styles.playlistCover}>
                  <CachedImage
                    src={getCoverUrl(coverUrl)}
                    fallbackSrc={fallbackArtwork(current.id)}
                    alt=""
                    fallbackIcon="Playlist"
                    iconSize={18}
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

        <Link to="/search" className={styles.exploreLink}>
          <span>{t('home.exploreCatalogue')}</span>
          <Icon name="ArrowUpRight" size={16} />
        </Link>
      </div>
    </aside>
  );
};

export default Sidebar;
