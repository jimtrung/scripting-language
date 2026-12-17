import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from '../../components/Shared/Modal';
import Button from '../../components/Shared/Button';
import CachedImage from '../../components/Shared/CachedImage';
import { Icon } from '../../components/Icons/Icons';
import { useCatalogue } from '../../hooks/useCatalogue';
import { getCoverUrl, DEFAULT_PLAYLIST_COVER } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import { formatDuration } from '../../utils/format';
import type { MessageMetadata, MessageType } from '../../types/messaging.types';
import styles from './MessagesPage.module.css';

interface ShareMusicModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShare: (payload: {
    messageType: MessageType;
    metadata: MessageMetadata;
    content: string;
  }) => Promise<void>;
}

export const ShareMusicModal: React.FC<ShareMusicModalProps> = ({
  isOpen,
  onClose,
  onShare,
}) => {
  const { i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const { tracks, playlists, artists } = useCatalogue();
  const [tab, setTab] = useState<'TRACK' | 'PLAYLIST' | 'ARTIST'>('TRACK');
  const [query, setQuery] = useState('');
  const [caption, setCaption] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredTracks = useMemo(() => {
    const list = tracks || [];
    if (!normalizedQuery) return list.slice(0, 20);
    return list
      .filter(
        (t) =>
          t.title.toLowerCase().includes(normalizedQuery) ||
          (t.artistName || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 20);
  }, [tracks, normalizedQuery]);

  const filteredPlaylists = useMemo(() => {
    const list = playlists || [];
    if (!normalizedQuery) return list.slice(0, 20);
    return list
      .filter(
        (p) =>
          p.name.toLowerCase().includes(normalizedQuery) ||
          (p.owner || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 20);
  }, [playlists, normalizedQuery]);

  const filteredArtists = useMemo(() => {
    const list = artists || [];
    if (!normalizedQuery) return list.slice(0, 20);
    return list
      .filter(
        (a) =>
          (a.name || '').toLowerCase().includes(normalizedQuery) ||
          (a.username || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 20);
  }, [artists, normalizedQuery]);

  const handleSelect = async (
    messageType: 'TRACK' | 'PLAYLIST' | 'ARTIST',
    id: string,
    metadata: MessageMetadata,
  ) => {
    setSendingId(id);
    setError(null);
    try {
      await onShare({ messageType, metadata, content: caption.trim() });
      setCaption('');
      setQuery('');
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Could not share item');
    } finally {
      setSendingId(null);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={isVi ? 'Chia sẻ âm nhạc' : 'Share Music'}>
      <div className={styles.shareModalBody}>
        <div className={styles.shareTabs} role="tablist" aria-label={isVi ? 'Danh mục âm nhạc' : 'Music category'}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'TRACK'}
            className={`${styles.shareTab} ${tab === 'TRACK' ? styles.shareTabActive : ''}`}
            onClick={() => setTab('TRACK')}
          >
            <Icon name="Music" size={15} />
            {isVi ? 'Bài hát' : 'Songs'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'PLAYLIST'}
            className={`${styles.shareTab} ${tab === 'PLAYLIST' ? styles.shareTabActive : ''}`}
            onClick={() => setTab('PLAYLIST')}
          >
            <Icon name="Playlist" size={15} />
            {isVi ? 'Danh sách phát' : 'Playlists'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'ARTIST'}
            className={`${styles.shareTab} ${tab === 'ARTIST' ? styles.shareTabActive : ''}`}
            onClick={() => setTab('ARTIST')}
          >
            <Icon name="Users" size={15} />
            {isVi ? 'Nghệ sĩ' : 'Artists'}
          </button>
        </div>

        <input
          type="search"
          className={styles.modalInput}
          placeholder={
            isVi
              ? tab === 'TRACK'
                ? 'Tìm bài hát...'
                : tab === 'PLAYLIST'
                  ? 'Tìm danh sách phát...'
                  : 'Tìm nghệ sĩ...'
              : `Search ${tab.toLowerCase()}s...`
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={isVi ? 'Tìm nhạc để chia sẻ' : 'Search music to share'}
        />

        <input
          type="text"
          className={styles.modalInput}
          placeholder={isVi ? 'Thêm lời nhắn (tùy chọn)...' : 'Add an optional note...'}
          value={caption}
          maxLength={300}
          onChange={(e) => setCaption(e.target.value)}
          aria-label={isVi ? 'Lời nhắn tùy chọn' : 'Optional message note'}
        />

        {error && <p className={styles.modalError} role="alert">{error}</p>}

        <div className={styles.shareList}>
          {tab === 'TRACK' &&
            (filteredTracks.length === 0 ? (
              <p className={styles.modalEmpty}>No matching tracks found.</p>
            ) : (
              filteredTracks.map((track) => (
                <div key={track.id} className={styles.shareRow}>
                  <div className={styles.shareThumb}>
                    <CachedImage
                      src={getCoverUrl(track.coverUrl || DEFAULT_PLAYLIST_COVER)}
                      fallbackSrc={fallbackArtwork(track.id)}
                      alt={track.title}
                      fallbackIcon="Music"
                      iconSize={18}
                      width={40}
                      height={40}
                      sizes="40px"
                    />
                  </div>
                  <div className={styles.shareInfo}>
                    <span className={styles.shareTitle}>{track.title}</span>
                    <span className={styles.shareSub}>
                      {track.artistName}
                      {track.duration ? ` · ${formatDuration(track.duration)}` : ''}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    disabled={sendingId !== null}
                    onClick={() =>
                      handleSelect('TRACK', track.id, {
                        trackId: track.id,
                        title: track.title,
                        artistName: track.artistName,
                      })
                    }
                  >
                    {sendingId === track.id ? 'Sending…' : 'Send'}
                  </Button>
                </div>
              ))
            ))}

          {tab === 'PLAYLIST' &&
            (filteredPlaylists.length === 0 ? (
              <p className={styles.modalEmpty}>No matching playlists found.</p>
            ) : (
              filteredPlaylists.map((pl) => (
                <div key={pl.id} className={styles.shareRow}>
                  <div className={styles.shareThumb}>
                    <CachedImage
                      src={getCoverUrl(pl.cover || DEFAULT_PLAYLIST_COVER)}
                      fallbackSrc={fallbackArtwork(pl.id)}
                      alt={pl.name}
                      fallbackIcon="Playlist"
                      iconSize={18}
                      width={40}
                      height={40}
                      sizes="40px"
                    />
                  </div>
                  <div className={styles.shareInfo}>
                    <span className={styles.shareTitle}>{pl.name}</span>
                    <span className={styles.shareSub}>
                      {pl.owner} · {pl.tracksData?.length ?? pl.trackIds?.length ?? 0} tracks
                    </span>
                  </div>
                  <Button
                    size="sm"
                    disabled={sendingId !== null}
                    onClick={() =>
                      handleSelect('PLAYLIST', pl.id, {
                        playlistId: pl.id,
                        name: pl.name,
                      })
                    }
                  >
                    {sendingId === pl.id ? 'Sending…' : 'Send'}
                  </Button>
                </div>
              ))
            ))}

          {tab === 'ARTIST' &&
            (filteredArtists.length === 0 ? (
              <p className={styles.modalEmpty}>No matching artists found.</p>
            ) : (
              filteredArtists.map((artist) => (
                <div key={artist.id} className={styles.shareRow}>
                  <div className={`${styles.shareThumb} ${styles.shareThumbRound}`}>
                    <CachedImage
                      src={getCoverUrl(artist.avatar || DEFAULT_PLAYLIST_COVER)}
                      fallbackSrc={fallbackArtwork(artist.id)}
                      alt={artist.name}
                      fallbackIcon="User"
                      iconSize={18}
                      width={40}
                      height={40}
                      sizes="40px"
                    />
                  </div>
                  <div className={styles.shareInfo}>
                    <span className={styles.shareTitle}>{artist.name}</span>
                    <span className={styles.shareSub}>@{artist.username}</span>
                  </div>
                  <Button
                    size="sm"
                    disabled={sendingId !== null}
                    onClick={() =>
                      handleSelect('ARTIST', artist.id, {
                        artistId: (artist as any).artistId || artist.id,
                        name: artist.name,
                      })
                    }
                  >
                    {sendingId === artist.id ? 'Sending…' : 'Send'}
                  </Button>
                </div>
              ))
            ))}
        </div>
      </div>
    </Modal>
  );
};

export default ShareMusicModal;
