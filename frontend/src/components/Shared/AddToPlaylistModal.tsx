import { useState, useEffect } from 'react';
import { useDispatch } from 'react-redux';
import Modal from './Modal';
import Button from './Button';
import { Icon } from '@/components/Icons/Icons';
import { useCatalogue } from '@/hooks/useCatalogue';
import { useAuth } from '@/hooks/useAuth';
import { playlistApi, mapPlaylistDTOToPlaylist } from '@/api/playlist.api';
import { addPlaylist, upsertPlaylist } from '@/store/homeDataSlice';
import type { Track } from '@/types';

interface AddToPlaylistModalProps {
  track: Track | null;
  isOpen: boolean;
  onClose: () => void;
}

const AddToPlaylistModal = ({ track, isOpen, onClose }: AddToPlaylistModalProps) => {
  const dispatch = useDispatch();
  const { profile } = useAuth();
  const { playlists } = useCatalogue();

  const [busyId, setBusyId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  // Quick-create new playlist inline
  const [newName, setNewName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [creating, setCreating] = useState(false);

  // Refresh playlists from backend when modal opens so newly created private playlists always appear
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    playlistApi
      .getAll()
      .then((dtos) => {
        if (cancelled || !Array.isArray(dtos)) return;
        for (const dto of dtos) {
          dispatch(upsertPlaylist(mapPlaylistDTOToPlaylist(dto)));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, dispatch]);

  if (!track) return null;

  const myUserId = profile?.userId || (profile as any)?.id;
  const editablePlaylists = myUserId
    ? playlists.filter((p) => p.ownerId === myUserId)
    : [];

  const handleAdd = async (playlistId: string) => {
    setBusyId(playlistId);
    setError(null);
    try {
      const updatedDto = await playlistApi.addTrack(playlistId, track.id);
      dispatch(upsertPlaylist(mapPlaylistDTOToPlaylist(updatedDto)));
      setAddedIds((prev) => ({ ...prev, [playlistId]: true }));
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not add track to playlist.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;

    setCreating(true);
    setError(null);
    try {
      const createdDto = await playlistApi.create({ name: trimmed, isPublic });
      const withTrackDto = await playlistApi.addTrack(createdDto.id, track.id);
      dispatch(addPlaylist(mapPlaylistDTOToPlaylist(withTrackDto)));
      setAddedIds((prev) => ({ ...prev, [createdDto.id]: true }));
      setNewName('');
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not create playlist.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Add "${track.title}" to Playlist`}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {error && (
          <p style={{ color: 'var(--status-error)', fontSize: '0.82rem' }}>{error}</p>
        )}

        {/* Existing playlists */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            maxHeight: '220px',
            overflowY: 'auto',
          }}
        >
          {editablePlaylists.length > 0 ? (
            editablePlaylists.map((playlist) => {
              const alreadyIn =
                addedIds[playlist.id] || Boolean(playlist.trackIds?.includes(track.id));
              return (
                <button
                  key={playlist.id}
                  type="button"
                  disabled={busyId === playlist.id || alreadyIn}
                  onClick={() => handleAdd(playlist.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    background: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                    textAlign: 'left',
                    opacity: alreadyIn ? 0.7 : 1,
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <strong style={{ fontSize: '0.88rem' }}>{playlist.name}</strong>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {playlist.description} · {playlist.tracksData?.length ?? playlist.trackIds?.length ?? 0} tracks
                    </span>
                  </span>
                  <span style={{ fontSize: '0.78rem', color: alreadyIn ? 'var(--accent-primary)' : 'var(--text-secondary)' }}>
                    {busyId === playlist.id ? 'Adding...' : alreadyIn ? 'Added ✓' : '+ Add'}
                  </span>
                </button>
              );
            })
          ) : (
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              You don&apos;t have any playlists yet. Create one below:
            </p>
          )}
        </div>

        {/* Quick-create new playlist */}
        <form
          onSubmit={handleCreateAndAdd}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            paddingTop: '10px',
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
            Or create a new playlist &amp; add track
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New playlist name..."
              style={{
                flex: '1 1 160px',
                minWidth: 0,
                padding: '10px',
                borderRadius: '8px',
                border: '1px solid var(--border-strong)',
                background: 'var(--bg-tertiary)',
                color: 'var(--text-primary)',
                fontSize: '0.85rem',
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setIsPublic((v) => !v)}
              title="Toggle Public / Private"
            >
              {isPublic ? 'Public' : 'Private'}
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={creating || !newName.trim()}>
              <Icon name="Plus" size={14} />
              <span>{creating ? '...' : 'Add'}</span>
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
};

export default AddToPlaylistModal;
