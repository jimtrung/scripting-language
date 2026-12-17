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
  toggleExpanded,
} from '../../store/playerSlice';
import { openReportTrackModal } from '../../store/uiSlice';
import { formatDuration } from '../../utils/format';
import { getCoverUrl } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import CachedImage from '../common/CachedImage';
import { Icon, type IconName } from '../Icons/Icons';
import styles from './PlayerBar.module.css';

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));
const EMPTY_ARTISTS: any[] = [];

const PlayerBar = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const { currentTrack, isPlaying, progress, volume, shuffle, repeat, isLoading } = useSelector(
    (state: RootState) => state.player,
  );
  const catalogueArtists = useSelector((state: RootState) => state.homeData?.artists ?? EMPTY_ARTISTS);

  const currentTime = currentTrack
    ? Math.floor((progress / 100) * (currentTrack.duration || 0))
    : 0;

  const progressBarRef = useRef<HTMLDivElement>(null);
  const volumeSliderRef = useRef<HTMLDivElement>(null);

  const seekFromClientX = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return;
    dispatch(setProgress(clampPercent(((clientX - rect.left) / rect.width) * 100)));
  };

  const volumeFromClientX = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return;
    dispatch(setVolume(clampPercent(((clientX - rect.left) / rect.width) * 100)));
  };

  // Dragging logic for progress (mouse + touch)
  const [isDraggingProgress, setIsDraggingProgress] = useState(false);
  const handleProgressMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    setIsDraggingProgress(true);
    seekFromClientX(event.clientX, event.currentTarget);
  };
  const handleProgressTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (!touch) return;
    setIsDraggingProgress(true);
    seekFromClientX(touch.clientX, event.currentTarget);
  };

  // Dragging logic for volume (mouse + touch)
  const [isDraggingVolume, setIsDraggingVolume] = useState(false);
  const handleVolumeMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    setIsDraggingVolume(true);
    volumeFromClientX(event.clientX, event.currentTarget);
  };
  const handleVolumeTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (!touch) return;
    setIsDraggingVolume(true);
    volumeFromClientX(touch.clientX, event.currentTarget);
  };

  useEffect(() => {
    const handleMoveClientX = (clientX: number) => {
      if (isDraggingProgress && progressBarRef.current) {
        seekFromClientX(clientX, progressBarRef.current);
      } else if (isDraggingVolume && volumeSliderRef.current) {
        volumeFromClientX(clientX, volumeSliderRef.current);
      }
    };

    const handleMouseMove = (event: MouseEvent) => handleMoveClientX(event.clientX);
    const handleTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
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

  const getVolumeIcon = (): IconName => {
    if (volume === 0) return 'VolumeMute';
    if (volume < 50) return 'VolumeLow';
    return 'VolumeHigh';
  };

  const handleProgressKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = progress + 5;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = progress - 5;
        break;
      case 'PageUp':
        next = progress + 10;
        break;
      case 'PageDown':
        next = progress - 10;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 100;
        break;
      default:
        break;
    }
    if (next !== null) {
      event.preventDefault();
      dispatch(setProgress(clampPercent(next)));
    }
  };

  const handleVolumeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = volume + 5;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = volume - 5;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 100;
        break;
      default:
        break;
    }
    if (next !== null) {
      event.preventDefault();
      dispatch(setVolume(clampPercent(next)));
    }
  };

  if (!currentTrack) {
    return null;
  }

  const duration = currentTrack.duration || 0;

  const handleGoToArtist = () => {
    const matched = catalogueArtists.find(
      (a) =>
        (currentTrack.artistId && a.id === currentTrack.artistId) ||
        (currentTrack.artistName &&
          a.name?.toLowerCase() === currentTrack.artistName.toLowerCase()),
    );
    const target = matched?.username || currentTrack.artistId || currentTrack.artistName;
    if (!target) return;
    navigate(`/profile/${encodeURIComponent(target)}`);
  };

  return (
    <div className={styles.playerBar}>
      {/* Left — track identity */}
      <div className={styles.trackInfo}>
        <button
          type="button"
          className={styles.cover}
          onClick={() => dispatch(toggleExpanded())}
          aria-label="Open player"
        >
          {currentTrack.coverUrl ? (
            <CachedImage
              src={getCoverUrl(currentTrack.coverUrl)}
              fallbackSrc={fallbackArtwork(currentTrack.id)}
              alt=""
              fallbackIcon="Music"
              iconSize={22}
              width={44}
              height={44}
              sizes="44px"
              priority
            />
          ) : (
            <Icon name="Music" size={22} />
          )}
        </button>
        <div className={styles.trackDetails}>
          <button
            type="button"
            className={styles.trackTitleBtn}
            onClick={() => dispatch(toggleExpanded())}
            aria-label={`Expand player for ${currentTrack.title}`}
          >
            <span className={styles.trackTitle}>{currentTrack.title}</span>
          </button>
          <button
            type="button"
            className={styles.trackArtist}
            onClick={handleGoToArtist}
            disabled={!currentTrack.artistId && !currentTrack.artistName}
          >
            {currentTrack.artistName || 'Unknown Artist'}
          </button>
        </div>
      </div>

      {/* Centre — transport and seek */}
      <div className={styles.controls}>
        <div className={styles.controlButtons}>
          <button
            type="button"
            className={`${styles.controlBtn} ${styles.shuffleBtn} ${shuffle ? styles.active : ''}`}
            onClick={() => dispatch(toggleShuffle())}
            title="Shuffle"
            aria-label="Shuffle"
            aria-pressed={shuffle}
          >
            <Icon name="Shuffle" size={20} />
          </button>
          <button
            type="button"
            className={styles.controlBtn}
            onClick={() => dispatch(previousTrack())}
            title="Previous"
            aria-label="Previous track"
          >
            <Icon name="SkipPrev" size={20} />
          </button>
          <button
            type="button"
            className={styles.playButton}
            onClick={() => dispatch(togglePlay())}
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isLoading ? (
              <span className={styles.spinner} aria-hidden="true" />
            ) : (
              <Icon name={isPlaying ? 'Pause' : 'Play'} size={20} />
            )}
          </button>
          <button
            type="button"
            className={styles.controlBtn}
            onClick={() => dispatch(nextTrack())}
            title="Next"
            aria-label="Next track"
          >
            <Icon name="SkipNext" size={20} />
          </button>
          <button
            type="button"
            className={`${styles.controlBtn} ${styles.repeatBtn} ${repeat !== 'off' ? styles.active : ''}`}
            onClick={() => dispatch(toggleRepeat())}
            title={`Repeat: ${repeat}`}
            aria-label={`Repeat ${repeat}`}
            aria-pressed={repeat !== 'off'}
          >
            <Icon name={repeat === 'one' ? 'RepeatOne' : 'Repeat'} size={20} />
          </button>
        </div>

        <div className={styles.progressContainer}>
          <span className={styles.time}>{formatDuration(currentTime)}</span>
          <div
            className={styles.progressBar}
            ref={progressBarRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
            aria-valuetext={`${formatDuration(currentTime)} of ${formatDuration(duration)}`}
            aria-orientation="horizontal"
            onMouseDown={handleProgressMouseDown}
            onTouchStart={handleProgressTouchStart}
            onKeyDown={handleProgressKeyDown}
          >
            <span className={styles.progressFill} style={{ width: `${progress}%` }} />
            <span className={styles.thumb} style={{ left: `${progress}%` }} aria-hidden="true" />
          </div>
          <span className={styles.time}>{formatDuration(duration)}</span>
        </div>
      </div>

      {/* Right — volume and expand */}
      <div className={styles.extraControls}>
        <div className={styles.volumeContainer}>
          <button
            type="button"
            className={styles.volumeIcon}
            onClick={handleToggleMute}
            aria-label={volume === 0 ? 'Unmute' : 'Mute'}
            aria-pressed={volume === 0}
          >
            <Icon name={getVolumeIcon()} size={20} />
          </button>
          <div
            className={styles.volumeSlider}
            ref={volumeSliderRef}
            role="slider"
            tabIndex={0}
            aria-label="Volume"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(volume)}
            aria-valuetext={`${Math.round(volume)}%`}
            aria-orientation="horizontal"
            onMouseDown={handleVolumeMouseDown}
            onTouchStart={handleVolumeTouchStart}
            onKeyDown={handleVolumeKeyDown}
          >
            <span className={styles.volumeFill} style={{ width: `${volume}%` }} />
            <span className={styles.thumb} style={{ left: `${volume}%` }} aria-hidden="true" />
          </div>
        </div>

        {currentTrack && (
          <button
            type="button"
            className={styles.expandBtn}
            onClick={() => dispatch(openReportTrackModal(currentTrack))}
            title={t('reportTrack.title', { defaultValue: 'Report Track' })}
            aria-label={`${t('reportTrack.title', { defaultValue: 'Report Track' })}: ${currentTrack.title}`}
          >
            <Icon name="AlertTriangle" size={17} />
          </button>
        )}

        <button
          type="button"
          className={styles.expandBtn}
          onClick={() => dispatch(toggleExpanded())}
          title="Expand"
          aria-label="Expand player"
        >
          <Icon name="Expand" size={20} />
        </button>
      </div>
    </div>
  );
};

export default PlayerBar;
