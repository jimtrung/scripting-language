import { useEffect, useRef } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '@/store/store';
import { closeContextMenu, openReportTrackModal, toggleLike } from '@/store/uiSlice';
import { Icon } from '@/components/Icons/Icons';
import { upsertPlaylist } from '@/store/homeDataSlice';
import { setQueue, setIsPlaying } from '@/store/playerSlice';
import { trackApi } from '@/api/track.api';
import { playlistApi, mapPlaylistDTOToPlaylist } from '@/api/playlist.api';
import { useAuth } from '@/hooks/useAuth';
import styles from './ContextMenu.module.css';

const ContextMenu = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const menuRef = useRef<HTMLDivElement>(null);
  const { profile } = useAuth();

  const { x, y, type, targetId } = useSelector((state: RootState) => state.ui.contextMenu);
  const homeTracks = useSelector((state: RootState) => state.homeData.tracks);
  const homePlaylists = useSelector((state: RootState) => state.homeData.playlists);
  const queueTracks = useSelector((state: RootState) => state.player.queue);
  const currentTrack = useSelector((state: RootState) => state.player.currentTrack);
  const likedSongIds = useSelector((state: RootState) => state.ui.likedSongIds);

  const track =
    homeTracks.find((t) => t.id === targetId) ||
    queueTracks.find((t) => t.id === targetId) ||
    (currentTrack?.id === targetId ? currentTrack : null);

  const isLiked = Boolean(track && likedSongIds.includes(track.id));

  // Show playlists owned by the current user only
  const myUserId = profile?.userId || (profile as any)?.id;
  const targetPlaylists = myUserId
    ? homePlaylists.filter((p) => p.ownerId === myUserId)
    : [];

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        dispatch(closeContextMenu());
      }
    };

    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [dispatch]);

  const menuWidth = Math.min(240, window.innerWidth - 16);
  const menuHeight = Math.min(340, window.innerHeight - 16);
  const adjustedPosition = {
    left: Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - menuHeight - 8)),
  };

  const handlePlayNow = () => {
    if (track) {
      dispatch(setQueue({ tracks: [track], startIndex: 0 }));
      dispatch(setIsPlaying(true));
    }
    dispatch(closeContextMenu());
  };

  const handleToggleLike = async () => {
    if (!track) return;
    dispatch(toggleLike(track.id));
    dispatch(closeContextMenu());
    try {
      if (isLiked) {
        await trackApi.removeFavorite(track.id);
      } else {
        await trackApi.addFavorite(track.id);
      }
    } catch (err) {
      // Revert optimistic update on failure
      dispatch(toggleLike(track.id));
      console.error('Failed to update favorites:', err);
    }
  };

  const handleAddToPlaylist = async (playlistId: string) => {
    if (!track) return;
    dispatch(closeContextMenu());
    try {
      const updatedDto = await playlistApi.addTrack(playlistId, track.id);
      dispatch(upsertPlaylist(mapPlaylistDTOToPlaylist(updatedDto)));
    } catch (err) {
      console.error('Failed to add track to playlist:', err);
    }
  };

  if (type !== 'track' || !track) return null;

  return (
    <div ref={menuRef} className={styles.menu} style={adjustedPosition}>
      <button className={styles.menuItem} onClick={handlePlayNow}>
        <span className={styles.menuIcon}>▶</span>
        Play Now
      </button>

      <div className={styles.divider} />

      <button className={styles.menuItem} onClick={handleToggleLike}>
        <span className={styles.menuIcon}>{isLiked ? '♥' : '♡'}</span>
        {isLiked ? 'Remove from Favourites' : 'Add to Favourites'}
      </button>

      <div className={styles.submenu}>
        <button className={styles.menuItem}>
          <span className={styles.menuIcon}>+</span>
          Add to Library / Playlist
        </button>
        <div className={styles.submenuItems}>
          {targetPlaylists.length > 0 ? (
            targetPlaylists.map((playlist) => (
              <button
                key={playlist.id}
                className={styles.menuItem}
                onClick={() => handleAddToPlaylist(playlist.id)}
              >
                {playlist.name}
              </button>
            ))
          ) : (
            <span className={styles.menuItem} style={{ opacity: 0.6, cursor: 'default' }}>
              No playlists yet — create one in Library
            </span>
          )}
        </div>
      </div>

      <div className={styles.divider} />

      <button
        type="button"
        className={styles.menuItem}
        onClick={() => {
          dispatch(closeContextMenu());
          dispatch(openReportTrackModal(track));
        }}
        style={{ color: 'var(--status-error)' }}
      >
        <span className={styles.menuIcon}>
          <Icon name="AlertTriangle" size={14} />
        </span>
        {t('reportTrack.title', { defaultValue: 'Report Track' })}
      </button>
    </div>
  );
};

export default ContextMenu;
