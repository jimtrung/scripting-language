import { useDispatch } from 'react-redux';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { setQueue, setIsPlaying } from '@/store/playerSlice';
import { openPremiumGate } from '@/store/uiSlice';
import { useAuth } from '@/hooks/useAuth';
import { getCoverUrl, DEFAULT_PLAYLIST_COVER } from '@/utils/urlUtil';
import { fallbackArtwork } from '@/utils/artwork';
import { Icon } from '@/components/Icons/Icons';
import CachedImage from '../CachedImage';
import type { Playlist, Track } from '@/types';
import styles from './PlaylistCard.module.css';

interface PlaylistCardProps {
  playlist: Playlist;
}

const PlaylistCard = ({ playlist }: PlaylistCardProps) => {
  const dispatch = useDispatch();
  const { t } = useTranslation();
  const { profile, user } = useAuth();
  const isUserPremium = Boolean(
    profile?.isPremium ||
      (profile as any)?.is_premium ||
      user?.isPremium ||
      user?.is_premium,
  );

  const tracks = (playlist as Playlist & { tracksData?: Track[] }).tracksData ?? [];

  const handlePlay = () => {
    if (tracks.length > 0) {
      const first = tracks[0];
      if (first && Boolean(first.isPremiumOnly || (first as any).is_premium_only) && !isUserPremium) {
        dispatch(openPremiumGate(first));
        return;
      }
      dispatch(setQueue({ tracks, startIndex: 0, playlistId: playlist.id }));
      dispatch(setIsPlaying(true));
    }
  };

  const resolveCover = (): string => {
    if (!playlist.cover || playlist.cover.startsWith('var(')) {
      return DEFAULT_PLAYLIST_COVER;
    }
    return getCoverUrl(playlist.cover) ?? DEFAULT_PLAYLIST_COVER;
  };

  return (
    <article className={styles.card}>
      <div className={styles.coverWrap}>
        <Link
          to={`/playlist/${playlist.id}`}
          className={styles.coverLink}
          aria-label={t('home.openPlaylist', { name: playlist.name })}
          tabIndex={-1}
        >
          <span className={styles.cover}>
            <CachedImage
              src={resolveCover()}
              fallbackSrc={fallbackArtwork(playlist.id)}
              alt=""
              fallbackIcon="Playlist"
              iconSize={40}
              width={180}
              height={180}
              sizes="(max-width: 640px) 50vw, 180px"
            />
          </span>
        </Link>
        <button
          type="button"
          className={styles.playButton}
          onClick={handlePlay}
          aria-label={t('home.playPlaylist', { name: playlist.name })}
          disabled={tracks.length === 0}
        >
          <Icon name="Play" size={20} />
        </button>
      </div>

      <p className={styles.meta}>
        {t('common.playlists')} · {tracks.length} {t('home.tracks')}
      </p>
      <h3 className={styles.title}>
        <Link to={`/playlist/${playlist.id}`} className={styles.titleLink}>
          {playlist.name}
        </Link>
      </h3>
      {playlist.description && <p className={styles.subtitle}>{playlist.description}</p>}
    </article>
  );
};

export default PlaylistCard;
