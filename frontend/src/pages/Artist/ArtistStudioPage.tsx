import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import {
  artistApi,
  type ArtistStats,
  type ArtistStudioPlaylist,
  type ArtistStudioTrack,
} from '@/api/artist.api';
import { useAuth } from '@/hooks/useAuth';
import { Icon } from '@/components/Icons/Icons';
import { getCoverUrl } from '@/utils/urlUtil';
import { setCurrentTrack, setIsPlaying, setQueue } from '@/store/slices/playerSlice';
import { clearHomeData } from '@/store/homeDataSlice';
import styles from './ArtistPages.module.css';

type StudioTab = 'stats' | 'tracks' | 'playlists' | 'profile';

function formatDuration(seconds?: number): string {
  const s = Math.max(Number(seconds) || 0, 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

const ArtistStudioPage: React.FC = () => {
  const { profile } = useAuth();
  const dispatch = useDispatch();

  const [activeTab, setActiveTab] = useState<StudioTab>('stats');
  const [stats, setStats] = useState<ArtistStats | null>(null);
  const [tracks, setTracks] = useState<ArtistStudioTrack[]>([]);
  const [playlists, setPlaylists] = useState<ArtistStudioPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Upload track form state
  const [trackTitle, setTrackTitle] = useState('');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverUrl, setCoverUrl] = useState('');
  const [duration, setDuration] = useState('210');
  const [trackNumber, setTrackNumber] = useState('1');
  const [isPremiumOnly, setIsPremiumOnly] = useState(false);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  // Create playlist form state
  const [playlistName, setPlaylistName] = useState('');
  const [playlistPublic, setPlaylistPublic] = useState(true);
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([]);
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);

  // Profile edit form state
  const [artistName, setArtistName] = useState('');
  const [artistGenre, setArtistGenre] = useState('');
  const [artistBio, setArtistBio] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [statsRes, tracksRes, playlistsRes] = await Promise.all([
        artistApi.getStudioStats(),
        artistApi.getStudioTracks(),
        artistApi.getStudioPlaylists(),
      ]);
      setStats(statsRes);
      setTracks(tracksRes);
      setPlaylists(playlistsRes);
      if (statsRes?.artist) {
        setArtistName(statsRes.artist.name || '');
        setArtistGenre(statsRes.artist.genre || '');
        setArtistBio(statsRes.artist.bio || '');
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load Artist Studio data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const maxPlays = useMemo(() => {
    const list = stats?.topTracks || [];
    return Math.max(1, ...list.map((t) => t.playCount || 0));
  }, [stats]);

  const handlePlayTrack = (track: ArtistStudioTrack) => {
    const queue = tracks.map((t) => ({
      id: t.id,
      artistId: t.artistId,
      artistName: t.artistName,
      title: t.title,
      audioUrl: t.audioUrl,
      coverUrl: t.coverUrl,
      trackNumber: t.trackNumber,
      duration: t.duration,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt || t.createdAt,
    }));
    const idx = queue.findIndex((t) => t.id === track.id);
    dispatch(setQueue(queue as any));
    dispatch(setCurrentTrack((queue[idx >= 0 ? idx : 0] || queue[0]) as any));
    dispatch(setIsPlaying(true));
  };

  const handleUploadTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!trackTitle.trim()) {
      setError('Please enter a track title.');
      return;
    }
    if (!audioFile && !audioUrl.trim()) {
      setError('Please upload an audio file or provide an audio URL.');
      return;
    }

    setUploadingTrack(true);
    try {
      await artistApi.uploadTrack({
        title: trackTitle.trim(),
        audioFile,
        audioUrl: audioUrl.trim() || undefined,
        coverFile,
        coverUrl: coverUrl.trim() || undefined,
        duration: Number(duration) || 210,
        trackNumber: Number(trackNumber) || 1,
        isPremiumOnly,
      });
      setTrackTitle('');
      setAudioFile(null);
      setAudioUrl('');
      setCoverFile(null);
      setCoverUrl('');
      setDuration('210');
      setTrackNumber(String(tracks.length + 2));
      setIsPremiumOnly(false);
      setNotice('Track uploaded successfully!');
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to upload track.');
    } finally {
      setUploadingTrack(false);
    }
  };

  const handleDeleteTrack = async (id: string, title: string) => {
    if (!window.confirm(`Delete track "${title}"? This action cannot be undone.`)) return;
    setError(null);
    setNotice(null);
    try {
      await artistApi.deleteTrack(id);
      setNotice(`Deleted track "${title}".`);
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to delete track.');
    }
  };

  const toggleTrackSelection = (id: string) => {
    setSelectedTrackIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!playlistName.trim()) {
      setError('Please enter a playlist name.');
      return;
    }

    setCreatingPlaylist(true);
    try {
      await artistApi.createPlaylist({
        name: playlistName.trim(),
        isPublic: playlistPublic,
        trackIds: selectedTrackIds,
      });
      setPlaylistName('');
      setPlaylistPublic(true);
      setSelectedTrackIds([]);
      setNotice('Playlist created successfully!');
      dispatch(clearHomeData());
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to create playlist.');
    } finally {
      setCreatingPlaylist(false);
    }
  };

  const handleDeletePlaylist = async (id: string, name: string) => {
    if (!window.confirm(`Delete playlist "${name}"?`)) return;
    setError(null);
    setNotice(null);
    try {
      await artistApi.deletePlaylist(id);
      setNotice(`Deleted playlist "${name}".`);
      dispatch(clearHomeData());
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to delete playlist.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSavingProfile(true);
    try {
      await artistApi.updateStudioProfile({
        name: artistName.trim(),
        genre: artistGenre.trim(),
        bio: artistBio.trim(),
      });
      setNotice('Artist profile updated!');
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to update artist profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const artist = stats?.artist;
  const avatarSrc = artist?.avatarUrl ? getCoverUrl(artist.avatarUrl) : '';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.studioIdentity}>
          <div className={styles.studioAvatar}>
            {avatarSrc ? (
              <img src={avatarSrc} alt={artist?.name || 'Artist'} />
            ) : (
              (artist?.name || profile?.name || 'A').charAt(0).toUpperCase()
            )}
          </div>
          <div>
            <span className={styles.overline}>Artist Studio</span>
            <h1 className={styles.title}>{artist?.name || profile?.name || 'Artist Studio'}</h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
              {artist?.isVerified && (
                <span className={`${styles.badge} ${styles.badgeAccent}`}>
                  <Icon name="Check" size={12} /> Verified Artist
                </span>
              )}
              {artist?.genre && <span className={styles.badge}>{artist.genre}</span>}
              <span className={styles.metaLabel} style={{ margin: 0 }}>
                {(stats?.followersCount ?? 0).toLocaleString()} Followers
              </span>
            </div>
          </div>
        </div>

        <div className={styles.headerActions}>
          <Link
            to={`/profile/${encodeURIComponent(profile?.username || artist?.username || 'me')}`}
            className={styles.btn}
          >
            <span>Public Profile</span>
            <Icon name="ArrowUpRight" size={15} />
          </Link>
          <button type="button" className={styles.btn} onClick={loadAll} disabled={loading}>
            Refresh
          </button>
        </div>
      </header>

      <nav className={styles.tabs} aria-label="Artist Studio sections">
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'stats' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('stats')}
        >
          <Icon name="Headphones" size={16} />
          <span>Stats & Overview</span>
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'tracks' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('tracks')}
        >
          <Icon name="Music" size={16} />
          <span>Tracks ({tracks.length})</span>
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'playlists' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('playlists')}
        >
          <Icon name="Playlist" size={16} />
          <span>Playlists ({playlists.length})</span>
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'profile' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('profile')}
        >
          <Icon name="User" size={16} />
          <span>Artist Profile</span>
        </button>
      </nav>

      {error && <div className={styles.alertError}>{error}</div>}
      {notice && <div className={styles.alertSuccess}>{notice}</div>}

      {loading && !stats ? (
        <div className={styles.card}>
          <p className={styles.cardSub}>Loading Artist Studio...</p>
        </div>
      ) : (
        <>
          {activeTab === 'stats' && (
            <>
              <section className={styles.kpiGrid} aria-label="Artist key statistics">
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Followers</span>
                  <span className={`${styles.kpiValue} ${styles.kpiAccent}`}>
                    {(stats?.followersCount ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Total Plays</span>
                  <span className={styles.kpiValue}>
                    {(stats?.totalPlays ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Track Likes</span>
                  <span className={styles.kpiValue}>
                    {(stats?.totalLikes ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Published Tracks</span>
                  <span className={styles.kpiValue}>
                    {(stats?.tracksCount ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>Playlists</span>
                  <span className={styles.kpiValue}>
                    {(stats?.playlistsCount ?? 0).toLocaleString()}
                  </span>
                </div>
              </section>

              <section className={styles.statsGrid}>
                <div className={styles.card}>
                  <div>
                    <h2 className={styles.cardTitle}>Top Performing Tracks</h2>
                    <p className={styles.cardSub}>Ranked by total streams and listener likes.</p>
                  </div>
                  {(stats?.topTracks?.length || 0) === 0 ? (
                    <div className={styles.emptyState}>
                      No tracks uploaded yet. Head to the Tracks tab to publish your first release.
                    </div>
                  ) : (
                    <div className={styles.list}>
                      {stats!.topTracks.map((track) => {
                        const pct = Math.min(100, Math.round(((track.playCount || 0) / maxPlays) * 100));
                        return (
                          <div key={track.id} className={styles.trackRow}>
                            <img
                              src={getCoverUrl(track.coverUrl)}
                              alt={track.title}
                              className={styles.trackCover}
                            />
                            <div className={styles.trackInfo}>
                              <div className={styles.trackTitle}>{track.title}</div>
                              <div className={styles.trackMeta}>
                                {track.playCount.toLocaleString()} plays · {track.likesCount.toLocaleString()} likes · {formatDuration(track.duration)}
                              </div>
                              <div className={styles.barTrack}>
                                <div className={styles.barFill} style={{ width: `${Math.max(pct, 4)}%` }} />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className={styles.card}>
                  <div>
                    <h2 className={styles.cardTitle}>Recent Followers</h2>
                    <p className={styles.cardSub}>Listeners who recently followed your artist page.</p>
                  </div>
                  {(stats?.recentFollowers?.length || 0) === 0 ? (
                    <div className={styles.emptyState}>
                      No followers yet. Share your public artist profile to grow your audience!
                    </div>
                  ) : (
                    <div className={styles.list}>
                      {stats!.recentFollowers.map((f) => (
                        <div key={f.id} className={styles.followerRow}>
                          <div className={styles.followerLeft}>
                            <span className={styles.followerAvatar}>
                              {f.avatarUrl ? (
                                <img src={getCoverUrl(f.avatarUrl)} alt={f.name} />
                              ) : (
                                (f.name || f.username || '?').charAt(0).toUpperCase()
                              )}
                            </span>
                            <div>
                              <div className={styles.trackTitle}>{f.name}</div>
                              <div className={styles.trackMeta}>@{f.username}</div>
                            </div>
                          </div>
                          <span className={styles.trackMeta}>
                            {new Date(f.followedAt).toLocaleDateString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          {activeTab === 'tracks' && (
            <div className={styles.splitGrid}>
              <div className={styles.card}>
                <div>
                  <h2 className={styles.cardTitle}>Upload New Track</h2>
                  <p className={styles.cardSub}>
                    Upload an audio file (MP3, WAV, FLAC, OGG) or link a hosted audio URL.
                  </p>
                </div>

                <form className={styles.form} onSubmit={handleUploadTrack}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="track-title">
                      Track Title *
                    </label>
                    <input
                      id="track-title"
                      type="text"
                      required
                      placeholder="e.g. Midnight Echoes"
                      className={styles.input}
                      value={trackTitle}
                      onChange={(e) => setTrackTitle(e.target.value)}
                    />
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-audio-file">
                        Audio File
                      </label>
                      <input
                        id="track-audio-file"
                        type="file"
                        accept="audio/*"
                        className={styles.input}
                        onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-audio-url">
                        Or Audio URL
                      </label>
                      <input
                        id="track-audio-url"
                        type="url"
                        placeholder="https://example.com/track.mp3"
                        className={styles.input}
                        value={audioUrl}
                        onChange={(e) => setAudioUrl(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-cover-file">
                        Cover Artwork File
                      </label>
                      <input
                        id="track-cover-file"
                        type="file"
                        accept="image/*"
                        className={styles.input}
                        onChange={(e) => setCoverFile(e.target.files?.[0] || null)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-cover-url">
                        Or Cover Image URL
                      </label>
                      <input
                        id="track-cover-url"
                        type="url"
                        placeholder="https://example.com/cover.jpg"
                        className={styles.input}
                        value={coverUrl}
                        onChange={(e) => setCoverUrl(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-duration">
                        Duration (seconds)
                      </label>
                      <input
                        id="track-duration"
                        type="number"
                        min={1}
                        max={3600}
                        className={styles.input}
                        value={duration}
                        onChange={(e) => setDuration(e.target.value)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-number">
                        Track Number
                      </label>
                      <input
                        id="track-number"
                        type="number"
                        min={1}
                        className={styles.input}
                        value={trackNumber}
                        onChange={(e) => setTrackNumber(e.target.value)}
                      />
                    </div>
                  </div>

                  <label className={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={isPremiumOnly}
                      onChange={(e) => setIsPremiumOnly(e.target.checked)}
                    />
                    <span>Premium-only exclusive track</span>
                  </label>

                  <div>
                    <button type="submit" className={styles.btnPrimary} disabled={uploadingTrack}>
                      <Icon name="Plus" size={16} />
                      <span>{uploadingTrack ? 'Uploading...' : 'Publish Track'}</span>
                    </button>
                  </div>
                </form>
              </div>

              <div className={styles.card}>
                <div>
                  <h2 className={styles.cardTitle}>Your Tracks</h2>
                  <p className={styles.cardSub}>{tracks.length} published track(s) in your catalog.</p>
                </div>

                {tracks.length === 0 ? (
                  <div className={styles.emptyState}>
                    You haven't uploaded any tracks yet.
                  </div>
                ) : (
                  <div className={styles.list}>
                    {tracks.map((track) => (
                      <div key={track.id} className={styles.trackRow}>
                        <img
                          src={getCoverUrl(track.coverUrl)}
                          alt={track.title}
                          className={styles.trackCover}
                        />
                        <div className={styles.trackInfo}>
                          <div className={styles.trackTitle}>
                            {track.title}{' '}
                            {track.isPremiumOnly && (
                              <span className={`${styles.badge} ${styles.badgeAccent}`} style={{ marginLeft: 6 }}>
                                PRO
                              </span>
                            )}
                          </div>
                          <div className={styles.trackMeta}>
                            {track.playCount.toLocaleString()} plays · {track.likesCount.toLocaleString()} likes · {formatDuration(track.duration)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={styles.btnGhost}
                          onClick={() => handlePlayTrack(track)}
                          aria-label={`Play ${track.title}`}
                        >
                          <Icon name="Play" size={14} />
                        </button>
                        <button
                          type="button"
                          className={styles.btnDanger}
                          onClick={() => handleDeleteTrack(track.id, track.title)}
                        >
                          Delete
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'playlists' && (
            <div className={styles.splitGrid}>
              <div className={styles.card}>
                <div>
                  <h2 className={styles.cardTitle}>Create Artist Playlist</h2>
                  <p className={styles.cardSub}>
                    Bundle your tracks into curated playlists for your listeners.
                  </p>
                </div>

                <form className={styles.form} onSubmit={handleCreatePlaylist}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="playlist-name">
                      Playlist Name *
                    </label>
                    <input
                      id="playlist-name"
                      type="text"
                      required
                      placeholder="e.g. Late Night Sessions"
                      className={styles.input}
                      value={playlistName}
                      onChange={(e) => setPlaylistName(e.target.value)}
                    />
                  </div>

                  <label className={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={playlistPublic}
                      onChange={(e) => setPlaylistPublic(e.target.checked)}
                    />
                    <span>Public playlist (visible to all listeners)</span>
                  </label>

                  {tracks.length > 0 && (
                    <div className={styles.field}>
                      <span className={styles.label}>
                        Add Your Tracks ({selectedTrackIds.length} selected)
                      </span>
                      <div className={styles.trackPicker}>
                        {tracks.map((track) => (
                          <label key={track.id} className={styles.checkboxRow}>
                            <input
                              type="checkbox"
                              checked={selectedTrackIds.includes(track.id)}
                              onChange={() => toggleTrackSelection(track.id)}
                            />
                            <span>{track.title}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <button type="submit" className={styles.btnPrimary} disabled={creatingPlaylist}>
                      <Icon name="Plus" size={16} />
                      <span>{creatingPlaylist ? 'Creating...' : 'Create Playlist'}</span>
                    </button>
                  </div>
                </form>
              </div>

              <div className={styles.card}>
                <div>
                  <h2 className={styles.cardTitle}>Your Playlists</h2>
                  <p className={styles.cardSub}>{playlists.length} playlist(s) created.</p>
                </div>

                {playlists.length === 0 ? (
                  <div className={styles.emptyState}>
                    No playlists created yet. Create one to showcase your releases.
                  </div>
                ) : (
                  <div className={styles.playlistGrid}>
                    {playlists.map((pl) => (
                      <div key={pl.id} className={styles.playlistCard}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <strong style={{ color: 'var(--text-primary)' }}>{pl.name}</strong>
                          <span className={`${styles.badge} ${pl.isPublic ? styles.badgeApproved : ''}`}>
                            {pl.isPublic ? 'Public' : 'Private'}
                          </span>
                        </div>
                        <span className={styles.trackMeta}>
                          {pl.trackCount} {pl.trackCount === 1 ? 'track' : 'tracks'}
                        </span>
                        <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                          <Link to={`/playlist/${pl.id}`} className={styles.btnGhost}>
                            Open
                          </Link>
                          <button
                            type="button"
                            className={styles.btnDanger}
                            onClick={() => handleDeletePlaylist(pl.id, pl.name)}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'profile' && (
            <div className={styles.card} style={{ maxWidth: 680 }}>
              <div>
                <h2 className={styles.cardTitle}>Edit Artist Identity</h2>
                <p className={styles.cardSub}>
                  Keep your public artist stage name, genre, and bio up to date.
                </p>
              </div>

              <form className={styles.form} onSubmit={handleSaveProfile}>
                <div className={styles.formRow}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="edit-artist-name">
                      Stage Name
                    </label>
                    <input
                      id="edit-artist-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      className={styles.input}
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="edit-artist-genre">
                      Primary Genre
                    </label>
                    <input
                      id="edit-artist-genre"
                      type="text"
                      maxLength={60}
                      className={styles.input}
                      value={artistGenre}
                      onChange={(e) => setArtistGenre(e.target.value)}
                    />
                  </div>
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="edit-artist-bio">
                    Bio
                  </label>
                  <textarea
                    id="edit-artist-bio"
                    maxLength={1000}
                    className={styles.textarea}
                    value={artistBio}
                    onChange={(e) => setArtistBio(e.target.value)}
                  />
                </div>

                <div>
                  <button type="submit" className={styles.btnPrimary} disabled={savingProfile}>
                    {savingProfile ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default ArtistStudioPage;
