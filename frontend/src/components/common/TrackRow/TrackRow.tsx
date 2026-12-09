import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '@/store/store';
import { setCurrentTrack, setIsPlaying, togglePlay } from '@/store/playerSlice';
import { openContextMenu } from '@/store/uiSlice';
import { formatDuration } from '@/utils/format';
import { Icon } from '@/components/Icons/Icons';
import CachedImage from '../CachedImage';
import { getCoverUrl } from '@/utils/urlUtil';
import { fallbackArtwork } from '@/utils/artwork';
import type { Track } from '@/types';
import styles from './TrackRow.module.css';

interface TrackRowProps {
  track: Track;
  index: number;
  showCover?: boolean;
}

const TrackRow = ({ track, index, showCover = true }: TrackRowProps) => {
  const dispatch = useDispatch();
  const { t } = useTranslation();
  const currentTrack = useSelector((state: RootState) => state.player.currentTrack);
  const isPlaying = useSelector((state: RootState) => state.player.isPlaying);

  const isCurrent = currentTrack?.id === track.id;
  const isActive = isCurrent && isPlaying;
  const actionLabel = isActive
    ? `${t('common.pause')} ${track.title}`
    : `${t('common.play')} ${track.title}`;

  const handlePlay = () => {
    if (isCurrent) {
      dispatch(togglePlay());
      return;
    }
    dispatch(setCurrentTrack(track));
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
        <button type="button" className={styles.titleButton} onClick={handlePlay} aria-label={actionLabel}>
          <span className={styles.title}>{track.title}</span>
          <span className={styles.artist}>{track.artistName || t('common.artists')}</span>
        </button>
      </div>

      <span className={styles.duration}>{formatDuration(track.duration || 0)}</span>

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
  );
};

export default TrackRow;
