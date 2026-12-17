import { useEffect, useState, useRef } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import {
  togglePlay,
  nextTrack,
  previousTrack,
  setProgress,
  setVolume,
  toggleShuffle,
  toggleRepeat,
  setExpanded
} from '../../store/playerSlice';
import { toggleLike, openReportTrackModal } from '../../store/uiSlice';
import { trackApi } from '../../api/track.api';
import { formatDuration } from '../../utils/format';
import { getCoverUrl } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import CachedImage from '../common/CachedImage';
import AddToPlaylistModal from '../Shared/AddToPlaylistModal';
import { Icon, type IconName } from '../Icons/Icons';
import styles from './ExpandedPlayer.module.css';

const EMPTY_ARTISTS: any[] = [];

const ExpandedPlayer = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const { currentTrack, isPlaying, progress, volume, shuffle, repeat, isLoading } = useSelector(
    (state: RootState) => state.player
  );
  const likedSongIds = useSelector((state: RootState) => state.ui.likedSongIds);
  const catalogueArtists = useSelector((state: RootState) => state.homeData?.artists ?? EMPTY_ARTISTS);
  const [showAddModal, setShowAddModal] = useState(false);

  const isLiked = Boolean(currentTrack && likedSongIds.includes(currentTrack.id));
  const progressPercent = currentTrack ? (progress / (currentTrack.duration || 1)) * 100 : 0;
  const currentTime = currentTrack ? Math.floor((progress / 100) * (currentTrack.duration || 0)) : 0;

  const seekFromClientX = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return;
    const percentage = ((clientX - rect.left) / rect.width) * 100;
    dispatch(setProgress(Math.min(100, Math.max(0, percentage))));
  };

  const volumeFromClientX = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return;
    const percentage = ((clientX - rect.left) / rect.width) * 100;
    dispatch(setVolume(Math.min(100, Math.max(0, percentage))));
  };

  const progressBarRef = useRef<HTMLDivElement>(null);
  const volumeSliderRef = useRef<HTMLDivElement>(null);

  // Dragging logic for progress (mouse + touch)
  const [isDraggingProgress, setIsDraggingProgress] = useState(false);
  const handleProgressMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    setIsDraggingProgress(true);
    seekFromClientX(e.clientX, e.currentTarget);
  };
  const handleProgressTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    setIsDraggingProgress(true);
    seekFromClientX(touch.clientX, e.currentTarget);
  };

  // Dragging logic for volume (mouse + touch)
  const [isDraggingVolume, setIsDraggingVolume] = useState(false);
  const handleVolumeMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    setIsDraggingVolume(true);
    volumeFromClientX(e.clientX, e.currentTarget);
  };
  const handleVolumeTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    setIsDraggingVolume(true);
    volumeFromClientX(touch.clientX, e.currentTarget);
  };

  useEffect(() => {
    const handleMoveClientX = (clientX: number) => {
      if (isDraggingProgress && progressBarRef.current) {
        seekFromClientX(clientX, progressBarRef.current);
      } else if (isDraggingVolume && volumeSliderRef.current) {
        volumeFromClientX(clientX, volumeSliderRef.current);
      }
    };

    const handleMouseMove = (e: MouseEvent) => handleMoveClientX(e.clientX);
    const handleTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (touch) handleMoveClientX(touch.clientX);
    };

    const handleEnd = () => {
      setIsDraggingProgress(false);
      setIsDraggingVolume(false);
    };

    if (isDraggingProgress || isDraggingVolume) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleEnd);
      window.addEventListener('touchmove', handleTouchMove, { passive: true });
      window.addEventListener('touchend', handleEnd);
      window.addEventListener('touchcancel', handleEnd);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleEnd);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleEnd);
      window.removeEventListener('touchcancel', handleEnd);
    };
  }, [isDraggingProgress, isDraggingVolume, dispatch]);

  // Mute logic
  const prevVolume = useRef(volume || 50);
  const handleToggleMute = () => {
    if (volume > 0) {
      prevVolume.current = volume;
      dispatch(setVolume(0));
    } else {
      dispatch(setVolume(prevVolume.current));
    }
  };

  const handleClose = () => {
    dispatch(setExpanded(false));
  };

  const handleGoToArtist = () => {
    if (!currentTrack) return;
    const matched = catalogueArtists.find(
      (a) =>
        (currentTrack.artistId && a.id === currentTrack.artistId) ||
        (currentTrack.artistName &&
          a.name?.toLowerCase() === currentTrack.artistName.toLowerCase()),
    );
    const target = matched?.username || currentTrack.artistId || currentTrack.artistName;
    if (!target) return;
    dispatch(setExpanded(false));
    navigate(`/profile/${encodeURIComponent(target)}`);
  };

  const handleToggleFavorite = async () => {
    if (!currentTrack) return;
    const wasLiked = isLiked;
    dispatch(toggleLike(currentTrack.id));
    try {
      if (wasLiked) {
        await trackApi.removeFavorite(currentTrack.id);
      } else {
        await trackApi.addFavorite(currentTrack.id);
      }
    } catch (err) {
      dispatch(toggleLike(currentTrack.id));
      console.error('Failed to update favourite:', err);
    }
  };



  if (!currentTrack) return null;

  const getVolumeIcon = (): IconName => {
    if (volume === 0) return 'VolumeMute';
    if (volume < 50) return 'VolumeLow';
    return 'VolumeHigh';
  };

  return (
    <div className={styles.overlay}>
      {/* Header */}
      <header className={styles.header}>
        <button className={styles.collapseBtn} onClick={handleClose}>
          <Icon name="ChevronDown" size={24} />
        </button>
        <div className={styles.nowPlaying}>
          <span className={styles.nowPlayingLabel}>Now Playing</span>
          <span className={styles.nowPlayingSource}>Music Streaming</span>
        </div>
        <div className={styles.headerSpacer} aria-hidden="true" />
      </header>

      {/* Main Content */}
      <div className={styles.content}>
        {/* Album Art */}
        <div className={styles.artwork}>
          {currentTrack.coverUrl ? (
            <CachedImage
              src={getCoverUrl(currentTrack.coverUrl)}
              fallbackSrc={fallbackArtwork(currentTrack.id)}
              alt={currentTrack.title}
              fallbackIcon="Music"
              iconSize={80}
            />
          ) : (
            <Icon name="Music" size={80} />
          )}
        </div>

        {/* Track Info */}
        <div className={styles.trackInfo}>
          <h1 className={styles.title}>{currentTrack.title}</h1>
          <button
            type="button"
            className={styles.artist}
            onClick={handleGoToArtist}
            disabled={!currentTrack.artistId && !currentTrack.artistName}
          >
            {currentTrack.artistName || 'Unknown Artist'}
          </button>
        </div>

        {/* Progress Bar */}
        <div className={styles.progress}>
          <div
            className={styles.progressBar}
            onMouseDown={handleProgressMouseDown}
            onTouchStart={handleProgressTouchStart}
            ref={progressBarRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
          >
            <div className={styles.progressTrack}>
              <div className={styles.progressFill} style={{ width: `${progress}%` }} />
            </div>
          </div>
          <div className={styles.times}>
            <span>{formatDuration(currentTime)}</span>
            <span>{formatDuration(currentTrack.duration || 0)}</span>
          </div>
        </div>

        {/* Main Controls */}
        <div className={styles.controls}>
          <button
            className={`${styles.controlBtn} ${shuffle ? styles.active : ''}`}
            onClick={() => dispatch(toggleShuffle())}
          >
            <Icon name="Shuffle" size={24} />
          </button>
          <button className={styles.controlBtn} onClick={() => dispatch(previousTrack())}>
            <Icon name="SkipPrev" size={28} />
          </button>
          <button className={styles.playButton} onClick={() => dispatch(togglePlay())}>
            {isLoading ? (
              <div className={styles.spinner}></div>
            ) : (
              <Icon name={isPlaying ? 'Pause' : 'Play'} size={32} />
            )}
          </button>
          <button className={styles.controlBtn} onClick={() => dispatch(nextTrack())}>
            <Icon name="SkipNext" size={28} />
          </button>
          <button
            className={`${styles.controlBtn} ${repeat !== 'off' ? styles.active : ''}`}
            onClick={() => dispatch(toggleRepeat())}
          >
            <Icon name={repeat === 'one' ? 'RepeatOne' : 'Repeat'} size={24} />
          </button>
        </div>

        {/* Bottom Actions */}
        <div className={styles.bottomActions}>
          <div className={styles.actionGroup}>
            <button
              type="button"
              className={`${styles.actionBtn} ${isLiked ? styles.liked : ''}`}
              onClick={handleToggleFavorite}
              aria-label={isLiked ? 'Remove from favourites' : 'Add to favourites'}
              aria-pressed={isLiked}
              title={isLiked ? 'Remove from favourites' : 'Add to favourites'}
            >
              <Icon name={isLiked ? 'Heart' : 'HeartOutline'} size={20} />
            </button>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => setShowAddModal(true)}
              aria-label="Add to playlist"
              title="Add to playlist"
            >
              <Icon name="Plus" size={20} />
            </button>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => {
                dispatch(setExpanded(false));
                dispatch(openReportTrackModal(currentTrack));
              }}
              aria-label={`${t('reportTrack.title', { defaultValue: 'Report Track' })}: ${currentTrack.title}`}
              title={t('reportTrack.title', { defaultValue: 'Report Track' })}
            >
              <Icon name="AlertTriangle" size={19} />
            </button>
          </div>

          <div className={styles.volume}>
            <button className={styles.volumeBtn} onClick={handleToggleMute} aria-label={volume === 0 ? 'Unmute' : 'Mute'}>
              <Icon name={getVolumeIcon()} size={20} />
            </button>
            <div
              className={styles.volumeSlider}
              onMouseDown={handleVolumeMouseDown}
              onTouchStart={handleVolumeTouchStart}
              ref={volumeSliderRef}
              role="slider"
              tabIndex={0}
              aria-label="Volume"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(volume)}
            >
              <div className={styles.volumeTrack}>
                <div className={styles.volumeFill} style={{ width: `${volume}%` }} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {showAddModal && (
        <AddToPlaylistModal
          track={currentTrack}
          isOpen={showAddModal}
          onClose={() => setShowAddModal(false)}
        />
      )}
    </div>
  );
};

export default ExpandedPlayer;
