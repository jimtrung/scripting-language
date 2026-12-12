import { useState, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import { addPlaylist } from '../../store/homeDataSlice';
import { setLikedSongIds } from '../../store/uiSlice';
import { Icon } from '../../components/Icons/Icons';
import PlaylistCard from '../../components/Shared/PlaylistCard';
import TrackRow from '../../components/Shared/TrackRow';
import Modal from '../../components/Shared/Modal';
import Button from '../../components/Shared/Button';
import { useCatalogue } from '../../hooks/useCatalogue';
import { useAuth } from '../../hooks/useAuth';
import { playlistApi, mapPlaylistDTOToPlaylist } from '../../api/playlist.api';
import { trackApi } from '../../api/track.api';
import type { Track, Playlist } from '../../types';
import styles from './LibraryPage.module.css';

interface Tab {
  id: 'playlists' | 'liked';
  label: string;
}

const LibraryPage = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const tabs: Tab[] = [
    { id: 'playlists', label: t('library.playlists') },
    { id: 'liked', label: t('library.likedSongs') },
  ];
  const navigate = useNavigate();
  const location = useLocation();
  const [activeTab, setActiveTab] = useState<'playlists' | 'liked'>(
    location.pathname.endsWith('/liked') ? 'liked' : 'playlists',
  );
  const { profile } = useAuth();
  const currentUserId = profile?.userId || (profile as any)?.id || null;
  const { playlists: apiPlaylists } = useCatalogue();
  const ownPlaylists = apiPlaylists.filter(
    (playlist) => Boolean(currentUserId) && playlist.ownerId === currentUserId,
  );
  const likedSongIds = useSelector((state: RootState) => state.ui.likedSongIds);
  const [likedSongs, setLikedSongs] = useState<Track[]>([]);
  const [loadingLiked, setLoadingLiked] = useState(false);

  // Create Playlist Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [playlistName, setPlaylistName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (location.pathname.endsWith('/liked')) {
      setActiveTab('liked');
    }
  }, [location.pathname]);

  useEffect(() => {
    setLoadingLiked(true);
    trackApi
      .getFavorites()
      .then((favDtos) => {
        const mapped = (Array.isArray(favDtos) ? favDtos : []) as unknown as Track[];
        setLikedSongs(mapped);
        dispatch(setLikedSongIds(mapped.map((t) => t.id)));
      })
      .catch((err) => console.error('Failed to load liked songs:', err))
      .finally(() => setLoadingLiked(false));
  }, [dispatch, likedSongIds.length]);

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = playlistName.trim();
    if (!trimmed) {
      setCreateError(t('library.nameRequired'));
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const createdDto = await playlistApi.create({ name: trimmed, isPublic });
      const mapped = mapPlaylistDTOToPlaylist(createdDto);
      dispatch(addPlaylist(mapped));
      setPlaylistName('');
      setIsPublic(true);
      setShowCreateModal(false);
    } catch (err) {
      console.error('Failed to create playlist:', err);
      setCreateError(t('library.createError'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className={styles.page}>
      {/* Header */}
      <header className={styles.header}>
        <h1 className={styles.title}>{t('library.title')}</h1>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => navigate('/search')}
            aria-label={t('library.searchLibrary')}
            title={t('common.search')}
          >
            <Icon name="Search" size={18} />
          </button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setCreateError(null);
              setShowCreateModal(true);
            }}
          >
            <Icon name="Plus" size={16} />
            <span>{t('library.newPlaylist')}</span>
          </Button>
        </div>
      </header>

      {/* Tabs */}
      <div className={styles.tabs}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`${styles.tab} ${activeTab === tab.id ? styles.active : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Playlists Tab */}
      {activeTab === 'playlists' && (
        <div className={styles.playlistGrid}>
          <div
            className={styles.likedCard}
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab('liked')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') setActiveTab('liked');
            }}
          >
            <div className={styles.likedCardIcon}>
              <Icon name="Heart" size={28} />
            </div>
            <h3 className={styles.likedCardTitle}>{t('library.likedSongs')}</h3>
            <p className={styles.likedCardMeta}>{t('library.songsCount', { count: likedSongIds.length })}</p>
          </div>

          {ownPlaylists.map((playlist: Playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} />
          ))}
        </div>
      )}

      {/* Liked Songs Tab */}
      {activeTab === 'liked' && (
        <>
          <div className={styles.likedBanner}>
            <div className={styles.likedIcon}>
              <Icon name="Heart" size={40} />
            </div>
            <div className={styles.likedInfo}>
              <div className={styles.likedLabel}>{t('playlist.label')}</div>
              <h2 className={styles.likedTitle}>{t('library.likedSongs')}</h2>
              <p className={styles.likedMeta}>{t('library.songsCount', { count: likedSongs.length })}</p>
            </div>
          </div>

          {loadingLiked ? (
            <div className={styles.empty}>
              <p>{t('library.loadingLiked')}</p>
            </div>
          ) : likedSongs.length > 0 ? (
            <div className={styles.trackList}>
              <div className={styles.trackListHeader}>
                <span>#</span>
                <span>Title</span>
                <span>
                  <Icon name="Clock" size={16} />
                </span>
              </div>
              {likedSongs.map((track, index) => (
                <TrackRow key={track.id} track={track} index={index + 1} />
              ))}
            </div>
          ) : (
            <div className={styles.empty}>
              <h3 className={styles.emptyTitle}>{t('library.noLikedTitle')}</h3>
              <p>{t('library.noLikedDesc')}</p>
            </div>
          )}
        </>
      )}

      {/* Create Playlist Modal */}
      <Modal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title={t('library.createModalTitle')}
      >
        <form
          onSubmit={handleCreatePlaylist}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              {t('library.playlistNameLabel')}
            </span>
            <input
              type="text"
              value={playlistName}
              onChange={(e) => setPlaylistName(e.target.value)}
              placeholder={t('library.playlistNamePlaceholder')}
              autoFocus
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--border-strong)',
                background: 'var(--bg-tertiary)',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              {t('library.visibilityLabel')}
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button
                type="button"
                size="sm"
                variant={isPublic ? 'primary' : 'outline'}
                onClick={() => setIsPublic(true)}
              >
                {t('library.public')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={!isPublic ? 'primary' : 'outline'}
                onClick={() => setIsPublic(false)}
              >
                {t('library.private')}
              </Button>
            </div>
          </div>

          {createError && (
            <p style={{ color: 'var(--status-error)', fontSize: '0.82rem' }}>{createError}</p>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowCreateModal(false)}
            >
              {t('library.cancel')}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={creating}>
              {creating ? t('library.creating') : t('library.create')}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default LibraryPage;
