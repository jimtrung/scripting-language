import { useEffect, useState, useRef } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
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
import { toggleLike } from '../../store/uiSlice';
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

  const handleProgressClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percentage = (x / rect.width) * 100;
    dispatch(setProgress(Math.min(100, Math.max(0, percentage))));
  };

  const handleVolumeClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percentage = (x / rect.width) * 100;
    dispatch(setVolume(Math.min(100, Math.max(0, percentage))));
  };

  const progressBarRef = useRef<HTMLDivElement>(null);
  const volumeSliderRef = useRef<HTMLDivElement>(null);

  // Dragging logic for progress
  const [isDraggingProgress, setIsDraggingProgress] = useState(false);
  const handleProgressMouseDown = (e: React.MouseEvent) => {
    setIsDraggingProgress(true);
    handleProgressClick(e as any);
  };

  // Dragging logic for volume
  const [isDraggingVolume, setIsDraggingVolume] = useState(false);
  const handleVolumeMouseDown = (e: React.MouseEvent) => {
    setIsDraggingVolume(true);
    handleVolumeClick(e as any);
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isDraggingProgress && progressBarRef.current) {
        const rect = progressBarRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const percentage = (x / rect.width) * 100;
        dispatch(setProgress(Math.min(100, Math.max(0, percentage))));
      } else if (isDraggingVolume && volumeSliderRef.current) {
        const rect = volumeSliderRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const percentage = (x / rect.width) * 100;
        dispatch(setVolume(Math.min(100, Math.max(0, percentage))));
      }
    };

    const handleMouseUp = () => {
      setIsDraggingProgress(false);
      setIsDraggingVolume(false);
    };

    if (isDraggingProgress || isDraggingVolume) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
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
            ref={progressBarRef}
          >
            <div className={styles.progressFill} style={{ width: `${progress}%` }} />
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
          </div>

          <div className={styles.volume}>
            <button className={styles.volumeBtn} onClick={handleToggleMute}>
              <Icon name={getVolumeIcon()} size={20} />
            </button>
            <div 
              className={styles.volumeSlider} 
              onMouseDown={handleVolumeMouseDown}
              ref={volumeSliderRef}
            >
              <div className={styles.volumeFill} style={{ width: `${volume}%` }} />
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
