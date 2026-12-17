import { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { RootState } from '@/store/store';
import { setCurrentTrack, setActivePlaylistId, setIsPlaying, togglePlay } from '@/store/playerSlice';
import { openContextMenu, openPremiumGate, toggleLike } from '@/store/uiSlice';
import { useAuth } from '@/hooks/useAuth';
import { trackApi } from '@/api/track.api';
import { formatDuration } from '@/utils/format';
import { Icon } from '@/components/Icons/Icons';
import CachedImage from '../CachedImage';
import AddToPlaylistModal from '@/components/Shared/AddToPlaylistModal';
import { getCoverUrl } from '@/utils/urlUtil';
import { fallbackArtwork } from '@/utils/artwork';
import type { Track } from '@/types';
import styles from './TrackRow.module.css';

interface TrackRowProps {
  track: Track;
  index: number;
  showCover?: boolean;
  playlistId?: string | null;
}

const EMPTY_ARTISTS: any[] = [];

const TrackRow = ({ track, index, showCover = true, playlistId = null }: TrackRowProps) => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const currentTrack = useSelector((state: RootState) => state.player.currentTrack);
  const isPlaying = useSelector((state: RootState) => state.player.isPlaying);
  const likedSongIds = useSelector((state: RootState) => state.ui.likedSongIds);
  const catalogueArtists = useSelector((state: RootState) => state.homeData?.artists ?? EMPTY_ARTISTS);
  const { profile, user } = useAuth();
  const isUserPremium = Boolean(
    profile?.isPremium ||
      (profile as any)?.is_premium ||
      user?.isPremium ||
      user?.is_premium,
  );
  const isLiked = likedSongIds.includes(track.id);
  const [showAddModal, setShowAddModal] = useState(false);

  const handleGoToArtist = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const matched = catalogueArtists.find(
      (a) =>
        (track.artistId && a.id === track.artistId) ||
        (track.artistName && a.name?.toLowerCase() === track.artistName.toLowerCase()),
    );
    const target = matched?.username || track.artistId || track.artistName;
    if (!target) return;
    navigate(`/profile/${encodeURIComponent(target)}`);
  };

  const handleToggleFavorite = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    dispatch(toggleLike(track.id));
    try {
      if (isLiked) {
        await trackApi.removeFavorite(track.id);
      } else {
        await trackApi.addFavorite(track.id);
      }
    } catch (err) {
      dispatch(toggleLike(track.id));
      console.error('Failed to update favorites:', err);
    }
  };

  const isCurrent = currentTrack?.id === track.id;
  const isActive = isCurrent && isPlaying;
  const isPremiumOnly = Boolean(track.isPremiumOnly || (track as any).is_premium_only);
  const actionLabel = isActive
    ? `${t('common.pause')} ${track.title}`
    : `${t('common.play')} ${track.title}`;

  const handlePlay = () => {
    if (isPremiumOnly && !isUserPremium) {
      dispatch(openPremiumGate(track));
      return;
    }
    if (isCurrent) {
      dispatch(togglePlay());
      return;
    }
    dispatch(setCurrentTrack(track));
    if (playlistId) {
      dispatch(setActivePlaylistId(playlistId));
    }
    dispatch(setIsPlaying(true));
  };

  const openMenu = (x: number, y: number) => {
    dispatch(
      openContextMenu({
        x,
        y,
        type: 'track',
        targetId: track.id,
      }),
    );
  };

  const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    openMenu(event.clientX, event.clientY);
  };

  const handleMoreClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu(rect.right, rect.bottom);
  };

  return (
    <div
      className={`${styles.trackRow} ${isCurrent ? styles.current : ''}`}
      onContextMenu={handleContextMenu}
    >
      <button
        type="button"
        className={styles.indexButton}
        onClick={handlePlay}
        aria-label={actionLabel}
      >
        <span className={styles.indexNumber} aria-hidden="true">
          {index}
        </span>
        <span className={styles.indexIcon} aria-hidden="true">
          <Icon name={isActive ? 'Pause' : 'Play'} size={14} />
        </span>
      </button>

      <div className={styles.info}>
        {showCover && (
          <div className={styles.cover}>
            <CachedImage
              src={track.coverUrl ? getCoverUrl(track.coverUrl) : undefined}
              fallbackSrc={fallbackArtwork(track.id)}
              alt=""
              fallbackIcon="Music"
              iconSize={18}
              width={44}
              height={44}
              sizes="44px"
            />
          </div>
        )}
        <div className={styles.titleBlock}>
          <button type="button" className={styles.titleButton} onClick={handlePlay} aria-label={actionLabel}>
            <span className={styles.title}>{track.title}</span>
            {isPremiumOnly && (
              <span className={styles.premiumBadge} title="Premium">
                <Icon name="Lock" size={10} />
                <span>PREMIUM</span>
              </span>
            )}
          </button>
          <button
            type="button"
            className={styles.artist}
            onClick={handleGoToArtist}
            disabled={!track.artistId && !track.artistName}
          >
            {track.artistName || t('common.artists')}
          </button>
        </div>
      </div>

      <span className={styles.duration}>{formatDuration(track.duration || 0)}</span>

      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
        <button
          type="button"
          className={styles.moreBtn}
          onClick={handleToggleFavorite}
          aria-label={isLiked ? `Remove ${track.title} from favourites` : `Add ${track.title} to favourites`}
          aria-pressed={isLiked}
          title={isLiked ? 'Remove from favourites' : 'Add to favourites'}
          style={isLiked ? { color: 'var(--accent-primary)', opacity: 1 } : undefined}
        >
          <Icon name={isLiked ? 'Heart' : 'HeartOutline'} size={16} />
        </button>
        <button
          type="button"
          className={styles.moreBtn}
          onClick={(e) => {
            e.stopPropagation();
            setShowAddModal(true);
          }}
          aria-label={`Add ${track.title} to playlist`}
          title="Add to playlist"
        >
          <Icon name="Plus" size={16} />
        </button>
        <button
          type="button"
          className={styles.moreBtn}
          onClick={handleMoreClick}
          aria-label={`${t('common.moreOptions')} · ${track.title}`}
          aria-haspopup="menu"
        >
          <Icon name="More" size={18} />
        </button>
      </div>

      {showAddModal && (
        <AddToPlaylistModal
          track={track}
          isOpen={showAddModal}
          onClose={() => setShowAddModal(false)}
        />
      )}
    </div>
  );
};

export default TrackRow;
