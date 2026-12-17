import React from 'react';
import { Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import { setCurrentTrack, setIsPlaying, togglePlay } from '../../store/playerSlice';
import { openPremiumGate } from '../../store/uiSlice';
import { useAuth } from '../../hooks/useAuth';
import { Icon } from '../../components/Icons/Icons';
import CachedImage from '../../components/Shared/CachedImage';
import { getCoverUrl, DEFAULT_PLAYLIST_COVER } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import { formatDuration } from '../../utils/format';
import type {
  ArtistMessageMetadata,
  MessageType,
  PlaylistMessageMetadata,
  TrackMessageMetadata,
} from '../../types/messaging.types';
import type { Track } from '../../types';
import styles from './MessagesPage.module.css';

interface MusicAttachmentCardProps {
  messageType: MessageType;
  metadata: any;
  isOwn: boolean;
}

export const MusicAttachmentCard: React.FC<MusicAttachmentCardProps> = ({
  messageType,
  metadata,
  isOwn,
}) => {
  const { i18n } = useTranslation();
  const isVi = (i18n.resolvedLanguage || i18n.language || '').startsWith('vi');
  const dispatch = useDispatch();
  const { profile } = useAuth();
  const currentTrack = useSelector((state: RootState) => state.player.currentTrack);
  const isPlaying = useSelector((state: RootState) => state.player.isPlaying);
  const isUserPremium = Boolean(profile?.isPremium || (profile as any)?.is_premium);

  if (!metadata || typeof metadata !== 'object') return null;

  if (messageType === 'TRACK') {
    const meta = metadata as TrackMessageMetadata;
    const isCurrentTrack = currentTrack?.id === meta.trackId;
    const isThisPlaying = isCurrentTrack && isPlaying;

    const handlePlayClick = () => {
      if (meta.isPremiumOnly && !isUserPremium) {
        dispatch(
          openPremiumGate({
            id: meta.trackId,
            title: meta.title,
            artistId: meta.artistId || '',
            artistName: meta.artistName,
            audioUrl: meta.audioUrl || '',
            coverUrl: meta.coverUrl || undefined,
            duration: meta.duration || 0,
            trackNumber: 1,
            isPremiumOnly: true,
            createdAt: '',
            updatedAt: '',
          }),
        );
        return;
      }

      if (isCurrentTrack) {
        dispatch(togglePlay());
        return;
      }

      const trackPayload: Track = {
        id: meta.trackId,
        title: meta.title,
        artistId: meta.artistId || '',
        artistName: meta.artistName || (isVi ? 'Nghệ sĩ chưa rõ' : 'Unknown Artist'),
        audioUrl: meta.audioUrl || '',
        coverUrl: meta.coverUrl || undefined,
        duration: meta.duration || 0,
        trackNumber: 1,
        isPremiumOnly: Boolean(meta.isPremiumOnly),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      dispatch(setCurrentTrack(trackPayload));
      dispatch(setIsPlaying(true));
    };

    return (
      <div className={`${styles.musicCard} ${isOwn ? styles.musicCardOwn : ''}`}>
        <div className={styles.musicCardThumb}>
          <CachedImage
            src={getCoverUrl(meta.coverUrl || DEFAULT_PLAYLIST_COVER)}
            fallbackSrc={fallbackArtwork(meta.trackId || meta.title)}
            alt={meta.title}
            fallbackIcon="Music"
            iconSize={22}
            width={52}
            height={52}
            sizes="52px"
          />
        </div>
        <div className={styles.musicCardMeta}>
          <span className={styles.musicCardBadge}>
            {isVi ? 'BÀI HÁT' : 'TRACK'}
            {meta.duration ? ` · ${formatDuration(meta.duration)}` : ''}
          </span>
          <strong className={styles.musicCardTitle}>{meta.title}</strong>
          <span className={styles.musicCardSub}>{meta.artistName}</span>
        </div>
        <button
          type="button"
          className={`${styles.musicPlayBtn} ${isThisPlaying ? styles.musicPlayBtnActive : ''}`}
          onClick={handlePlayClick}
          aria-label={isThisPlaying ? `Pause ${meta.title}` : `Play ${meta.title}`}
        >
          <Icon name={isThisPlaying ? 'Pause' : 'Play'} size={18} />
        </button>
      </div>
    );
  }

  if (messageType === 'PLAYLIST') {
    const meta = metadata as PlaylistMessageMetadata;
    return (
      <Link
        to={`/playlist/${meta.playlistId}`}
        className={`${styles.musicCard} ${styles.musicCardLink} ${isOwn ? styles.musicCardOwn : ''}`}
      >
        <div className={styles.musicCardThumb}>
          <CachedImage
            src={getCoverUrl(meta.coverUrl || DEFAULT_PLAYLIST_COVER)}
            fallbackSrc={fallbackArtwork(meta.playlistId || meta.name)}
            alt={meta.name}
            fallbackIcon="Playlist"
            iconSize={22}
            width={52}
            height={52}
            sizes="52px"
          />
        </div>
        <div className={styles.musicCardMeta}>
          <span className={styles.musicCardBadge}>
            {isVi
              ? `DANH SÁCH PHÁT · ${meta.trackCount ?? 0} bài hát`
              : `PLAYLIST · ${meta.trackCount ?? 0} tracks`}
          </span>
          <strong className={styles.musicCardTitle}>{meta.name}</strong>
          <span className={styles.musicCardSub}>
            {isVi ? 'bởi ' : 'by '}
            {meta.ownerName || meta.ownerUsername || (isVi ? 'Người dùng Resonance' : 'Resonance user')}
          </span>
        </div>
        <span className={styles.musicCardArrow} aria-hidden="true">
          <Icon name="ArrowUpRight" size={18} />
        </span>
      </Link>
    );
  }

  if (messageType === 'ARTIST') {
    const meta = metadata as ArtistMessageMetadata;
    const profilePath = meta.username ? `/profile/${meta.username}` : '/search';
    return (
      <Link
        to={profilePath}
        className={`${styles.musicCard} ${styles.musicCardLink} ${isOwn ? styles.musicCardOwn : ''}`}
      >
        <div className={`${styles.musicCardThumb} ${styles.musicCardThumbRound}`}>
          <CachedImage
            src={getCoverUrl(meta.avatarUrl || DEFAULT_PLAYLIST_COVER)}
            fallbackSrc={fallbackArtwork(meta.artistId || meta.name)}
            alt={meta.name}
            fallbackIcon="User"
            iconSize={22}
            width={52}
            height={52}
            sizes="52px"
          />
        </div>
        <div className={styles.musicCardMeta}>
          <span className={styles.musicCardBadge}>
            {isVi ? 'NGHỆ SĨ' : 'ARTIST'}
            {meta.isVerified ? (isVi ? ' · ĐÃ XÁC MINH' : ' · VERIFIED') : ''}
          </span>
          <strong className={styles.musicCardTitle}>{meta.name}</strong>
          <span className={styles.musicCardSub}>
            {meta.genre || (meta.username ? `@${meta.username}` : isVi ? 'Nghệ sĩ Resonance' : 'Resonance Artist')}
          </span>
        </div>
        <span className={styles.musicCardArrow} aria-hidden="true">
          <Icon name="ArrowUpRight" size={18} />
        </span>
      </Link>
    );
  }

  return null;
};

export default MusicAttachmentCard;
