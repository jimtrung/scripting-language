import { useParams, useNavigate } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import { setQueue, setIsPlaying, toggleShuffle } from '../../store/playerSlice';
import { openPremiumGate } from '../../store/uiSlice';
import { upsertPlaylist, removePlaylist } from '../../store/homeDataSlice';
import { getCoverUrl } from '../../utils/urlUtil';
import { getImageVariantUrl } from '../../utils/imageVariants';
import { Icon } from '../../components/Icons/Icons';
import TrackRow from '../../components/Shared/TrackRow';
import Modal from '../../components/Shared/Modal';
import Button from '../../components/Shared/Button';
import { useCatalogue } from '../../hooks/useCatalogue';
import { useAuth } from '../../hooks/useAuth';
import type { Track, Playlist } from '../../types';
import styles from './PlaylistPage.module.css';
import { useEffect, useRef, useState } from 'react';
import { playlistApi, mapPlaylistDTOToPlaylist } from '../../api/playlist.api';

const PlaylistPage = () => {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const userPlaylists = useSelector((state: RootState) => state.ui.userPlaylists);
  const shuffle = useSelector((state: RootState) => state.player.shuffle);

  const [dbPlaylist, setDbPlaylist] = useState<Playlist | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAddTracksModal, setShowAddTracksModal] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletingPlaylist, setDeletingPlaylist] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [trackSearch, setTrackSearch] = useState('');
  const [addingTrackId, setAddingTrackId] = useState<string | null>(null);
  const { tracks: catalogueTracks } = useCatalogue();
  const { profile } = useAuth();

  useEffect(() => {
    if (!showMoreMenu) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowMoreMenu(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showMoreMenu]);

  useEffect(() => {
    if (!id) return;

    setLoading(true);
    setError(null);

    // Try to fetch specific playlist first
    playlistApi
      .getById(id)
      .then((dto) => {
        console.log('Playlist loaded from DB:', dto);
        setDbPlaylist(mapPlaylistDTOToPlaylist(dto));
      })
      .catch((err) => {
        console.error('Error loading playlist by ID:', err);
        console.error('Attempted to fetch: /playlist/' + id);
        console.error('Error details:', err.response?.status, err.response?.data);

        // Fallback: try to fetch all playlists and find it
        console.log('Falling back to getAll()...');
        return playlistApi
          .getAll()
          .then((dtos) => {
            const found = dtos.find((d) => d.id === id);
            if (found) {
              console.log('Found playlist in getAll():', found);
              setDbPlaylist(mapPlaylistDTOToPlaylist(found));
            } else {
              console.warn('Playlist not found in any playlists');
              setError('Playlist not found');
            }
          })
          .catch((err2) => {
            console.error('Error fetching all playlists:', err2);
            setError('Failed to load playlist');
          });
      })
      .finally(() => {
        setLoading(false);
      });
  }, [id]);

  let playlist: Playlist | undefined = dbPlaylist || undefined;

  if (!playlist) {
    const userPlaylist = userPlaylists.find((p) => p.id === id);
    if (userPlaylist) {
      playlist = {
        ...userPlaylist,
        description: `${userPlaylist.trackIds.length} songs`,
        owner: 'You',
        ownerId: 'u1',
        cover: 'var(--color-bg-highlight)',
        followers: 0,
      };
    }
  }

  if (loading) {
    return (
      <div className={styles.page}>
        <div style={{ padding: '2rem' }}>{t('playlist.loading')}</div>
      </div>
    );
  }

  const myUserId = profile?.userId || (profile as any)?.id;
  const isPrivateAndNotOwner =
    playlist &&
    (playlist as any).isPublic === false &&
    (!myUserId || playlist.ownerId !== myUserId);

  if (error || !playlist || isPrivateAndNotOwner) {
    return (
      <div className={styles.page}>
        <div style={{ padding: '2rem' }}>
          <h1>{t('playlist.notFound')}</h1>
          <p>{error || t('playlist.loadError')}</p>
        </div>
      </div>
    );
  }

  const tracks: Track[] = (playlist as any)?.tracksData || [];
  const canEditPlaylist = Boolean(myUserId) && playlist.ownerId === myUserId;

  const handleAddTrackToThisPlaylist = async (trackId: string) => {
    if (!playlist?.id) return;
    setAddingTrackId(trackId);
    try {
      const updatedDto = await playlistApi.addTrack(playlist.id, trackId);
      const mapped = mapPlaylistDTOToPlaylist(updatedDto);
      setDbPlaylist(mapped);
      dispatch(upsertPlaylist(mapped));
    } catch (err) {
      console.error('Failed to add track to playlist:', err);
    } finally {
      setAddingTrackId(null);
    }
  };

  const handleCopyPlaylistLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard errors in restricted environments
    }
    setShowMoreMenu(false);
  };

  const handleDeletePlaylist = async () => {
    if (!playlist?.id || !canEditPlaylist) return;
    setDeletingPlaylist(true);
    setDeleteError(null);
    try {
      await playlistApi.delete(playlist.id);
      dispatch(removePlaylist(playlist.id));
      setShowDeleteModal(false);
      navigate('/library');
    } catch (err: any) {
      setDeleteError(
        err?.response?.data?.message || 'Failed to delete playlist. Please try again.',
      );
    } finally {
      setDeletingPlaylist(false);
    }
  };

  const filteredAddableTracks = catalogueTracks.filter((t) => {
    const inPlaylist = tracks.some((existing) => existing.id === t.id);
    if (inPlaylist) return false;
    const q = trackSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      t.title.toLowerCase().includes(q) ||
      (t.artistName || '').toLowerCase().includes(q)
    );
  });

  // Use playlist cover from database (which is first track's cover), or calculate from first track
  const rawCoverUrl =
    playlist.cover && playlist.cover.startsWith('http')
      ? playlist.cover
      : playlist.cover
        ? getCoverUrl(playlist.cover)
        : tracks.length > 0
          ? getCoverUrl(tracks[0]?.coverUrl)
          : undefined;
  const coverUrl = getImageVariantUrl(rawCoverUrl, 300);

  const coverStyle = coverUrl
    ? {
        backgroundImage: `url(${coverUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
    : {};

  const handlePlayAll = () => {
    if (tracks.length > 0) {
      const isUserPremium = Boolean(profile?.isPremium || (profile as any)?.is_premium);
      const first = tracks[0];
      if (
        first &&
        Boolean(first.isPremiumOnly || (first as any).is_premium_only) &&
        !isUserPremium
      ) {
        dispatch(openPremiumGate(first));
        return;
      }
      dispatch(setQueue({ tracks, startIndex: 0, playlistId: playlist.id }));
      dispatch(setIsPlaying(true));
    }
  };

  const totalDuration = tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
  const formatTotalDuration = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    if (hours > 0) {
      return `${hours} hr ${mins} min`;
    }
    return `${mins} min`;
  };

  return (
    <div className={styles.page}>
      {/* Header */}
      <header className={styles.header}>
        <div className={styles.cover} style={coverStyle}>
          {!coverUrl && <Icon name="Playlist" size={72} />}
        </div>
        <div className={styles.info}>
          <span className={styles.type}>Playlist</span>
          <h1 className={styles.title}>{playlist.name}</h1>
          <p className={styles.description}>{playlist.description}</p>
          <div className={styles.meta}>
            <span>{playlist.owner}</span>
            <span className={styles.dot} />
            <span>{tracks.length} songs</span>
            <span className={styles.dot} />
            <span>{formatTotalDuration(totalDuration)}</span>
          </div>
        </div>
      </header>

      {/* Controls */}
      <div className={styles.controls}>
        <button className={styles.playBtn} onClick={handlePlayAll}>
          <Icon name="Play" size={24} />
        </button>
        <button
          className={`${styles.shuffleBtn} ${shuffle ? styles.active : ''}`}
          onClick={() => dispatch(toggleShuffle())}
        >
          <Icon name="Shuffle" size={22} />
        </button>
        {canEditPlaylist && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setTrackSearch('');
              setShowAddTracksModal(true);
            }}
          >
            <Icon name="Plus" size={16} />
            <span>Add Tracks</span>
          </Button>
        )}
        <div className={styles.moreMenuWrapper} ref={moreMenuRef}>
          <button
            type="button"
            className={styles.moreBtn}
            aria-label="More playlist options"
            aria-haspopup="menu"
            aria-expanded={showMoreMenu}
            onClick={() => setShowMoreMenu((prev) => !prev)}
          >
            <Icon name="More" size={22} />
          </button>
          {showMoreMenu && (
            <div className={styles.moreDropdown} role="menu">
              <button
                type="button"
                className={styles.moreDropdownItem}
                role="menuitem"
                onClick={handleCopyPlaylistLink}
              >
                <Icon name="Link" size={16} />
                <span>{copiedLink ? 'Link copied' : 'Copy link'}</span>
              </button>
              {canEditPlaylist && (
                <button
                  type="button"
                  className={`${styles.moreDropdownItem} ${styles.moreDropdownDanger}`}
                  role="menuitem"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setDeleteError(null);
                    setShowDeleteModal(true);
                  }}
                >
                  <Icon name="Trash" size={16} />
                  <span>Delete playlist</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Track List */}
      <div className={styles.trackList}>
        <div className={styles.trackListHeader}>
          <span>#</span>
          <span>Title</span>
          <span>
            <Icon name="Clock" size={16} />
          </span>
        </div>
        {tracks.map((track, index) => (
          <TrackRow key={track.id} track={track} index={index + 1} playlistId={playlist.id} />
        ))}
      </div>

      {/* Add Tracks to Playlist Modal */}
      <Modal
        isOpen={showAddTracksModal}
        onClose={() => setShowAddTracksModal(false)}
        title={`Add Tracks to "${playlist.name}"`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <input
            type="text"
            value={trackSearch}
            onChange={(e) => setTrackSearch(e.target.value)}
            placeholder="Search tracks or artists..."
            autoFocus
            style={{
              padding: '8px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-tertiary)',
              color: 'var(--text-primary)',
              fontSize: '0.85rem',
            }}
          />

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              maxHeight: '300px',
              overflowY: 'auto',
            }}
          >
            {filteredAddableTracks.length > 0 ? (
              filteredAddableTracks.slice(0, 30).map((t) => (
                <div
                  key={t.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    background: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: '0.86rem',
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {t.title}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {t.artistName || 'Unknown Artist'}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={addingTrackId === t.id}
                    onClick={() => handleAddTrackToThisPlaylist(t.id)}
                  >
                    {addingTrackId === t.id ? 'Adding...' : '+ Add'}
                  </Button>
                </div>
              ))
            ) : (
              <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', padding: '8px 0' }}>
                No matching tracks available to add.
              </p>
            )}
          </div>
        </div>
      </Modal>

      {/* Delete Playlist Confirmation Modal */}
      <Modal
        isOpen={showDeleteModal}
        onClose={() => !deletingPlaylist && setShowDeleteModal(false)}
        title="Delete playlist"
      >
        <div className={styles.deleteModalBody}>
          <p className={styles.deleteModalText}>
            Are you sure you want to delete <strong>{playlist.name}</strong>? This action cannot be
            undone.
          </p>
          {deleteError && <p className={styles.deleteModalError}>{deleteError}</p>}
          <div className={styles.deleteModalActions}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deletingPlaylist}
              onClick={() => setShowDeleteModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className={styles.deleteConfirmBtn}
              disabled={deletingPlaylist}
              onClick={handleDeletePlaylist}
            >
              {deletingPlaylist ? 'Deleting...' : 'Delete'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default PlaylistPage;
