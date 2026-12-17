import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { useTranslation } from 'react-i18next';
import {
  artistApi,
  type ArtistStats,
  type ArtistStudioPlaylist,
  type ArtistStudioTrack,
} from '@/api/artist.api';
import { reportingApi } from '@/api/reporting.api';
import { useAuth } from '@/hooks/useAuth';
import { Icon } from '@/components/Icons/Icons';
import { getCoverUrl } from '@/utils/urlUtil';
import { setCurrentTrack, setIsPlaying, setQueue } from '@/store/slices/playerSlice';
import { clearHomeData } from '@/store/homeDataSlice';
import styles from './ArtistPages.module.css';

type StudioTab = 'stats' | 'tracks' | 'playlists' | 'moderation' | 'profile';

function formatDuration(seconds?: number): string {
  const s = Math.max(Number(seconds) || 0, 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function detectAudioDuration(source: File | string): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio();
    const isFile = source instanceof File;
    const objectUrl = isFile ? URL.createObjectURL(source) : null;
    let settled = false;

    const cleanup = () => {
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.src = '';
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };

    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(value);
    };

    const timer = window.setTimeout(() => finish(null), 8000);

    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        finish(Math.max(1, Math.round(audio.duration)));
      } else {
        finish(null);
      }
    };
    audio.onerror = () => finish(null);
    audio.src = objectUrl || (source as string);
  });
}

const ArtistStudioPage: React.FC = () => {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const dispatch = useDispatch();

  const [activeTab, setActiveTab] = useState<StudioTab>('stats');
  const [stats, setStats] = useState<ArtistStats | null>(null);
  const [tracks, setTracks] = useState<ArtistStudioTrack[]>([]);
  const [playlists, setPlaylists] = useState<ArtistStudioPlaylist[]>([]);
  const [artistReports, setArtistReports] = useState<any[]>([]);
  const [artistNotifications, setArtistNotifications] = useState<any[]>([]);
  const [unreadModCount, setUnreadModCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Upload track form state
  const [trackTitle, setTrackTitle] = useState('');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverUrl, setCoverUrl] = useState('');
  const [detectedDuration, setDetectedDuration] = useState<number | null>(null);
  const [detectingDuration, setDetectingDuration] = useState(false);
  const [trackNumber, setTrackNumber] = useState('1');
  const [isPremiumOnly, setIsPremiumOnly] = useState(false);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);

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
      const [statsRes, tracksRes, playlistsRes, reportsRes] = await Promise.all([
        artistApi.getStudioStats(),
        artistApi.getStudioTracks(),
        artistApi.getStudioPlaylists(),
        reportingApi.listArtistReports().catch(() => null),
      ]);
      setStats(statsRes);
      setTracks(tracksRes);
      setPlaylists(playlistsRes);
      if (reportsRes) {
        setArtistReports(reportsRes.reports || []);
        setArtistNotifications(reportsRes.notifications || []);
        setUnreadModCount(Number(reportsRes.unreadNotificationCount || 0));
      }
      if (statsRes?.artist) {
        setArtistName(statsRes.artist.name || '');
        setArtistGenre(statsRes.artist.genre || '');
        setArtistBio(statsRes.artist.bio || '');
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || t('artistStudio.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Automatically detect audio duration whenever an audio file or audio URL changes
  useEffect(() => {
    let cancelled = false;
    const trimmedUrl = audioUrl.trim();

    if (!audioFile && !trimmedUrl) {
      setDetectedDuration(null);
      setDetectingDuration(false);
      return;
    }

    const source: File | string = audioFile || trimmedUrl;
    const delayMs = audioFile ? 0 : 400;

    setDetectingDuration(true);
    const timer = window.setTimeout(async () => {
      const secs = await detectAudioDuration(source);
      if (!cancelled) {
        setDetectedDuration(secs);
        setDetectingDuration(false);
      }
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [audioFile, audioUrl]);

  const maxPlays = useMemo(() => {
    const list = stats?.topTracks || [];
    return Math.max(1, ...list.map((tr) => tr.playCount || 0));
  }, [stats]);

  const handlePlayTrack = (track: ArtistStudioTrack) => {
    const queue = tracks.map((tr) => ({
      id: tr.id,
      artistId: tr.artistId,
      artistName: tr.artistName,
      title: tr.title,
      audioUrl: tr.audioUrl,
      coverUrl: tr.coverUrl,
      trackNumber: tr.trackNumber,
      duration: tr.duration,
      createdAt: tr.createdAt,
      updatedAt: tr.updatedAt || tr.createdAt,
    }));
    const idx = queue.findIndex((tr) => tr.id === track.id);
    dispatch(setQueue(queue as any));
    dispatch(setCurrentTrack((queue[idx >= 0 ? idx : 0] || queue[0]) as any));
    dispatch(setIsPlaying(true));
  };

  const handleUploadTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!trackTitle.trim()) {
      setError(t('artistStudio.upload.titleRequired'));
      return;
    }
    if (!audioFile && !audioUrl.trim()) {
      setError(t('artistStudio.upload.audioRequired'));
      return;
    }

    setUploadingTrack(true);
    try {
      let resolvedDuration = detectedDuration;
      if (resolvedDuration === null) {
        const source: File | string = audioFile || audioUrl.trim();
        resolvedDuration = await detectAudioDuration(source);
      }

      await artistApi.uploadTrack({
        title: trackTitle.trim(),
        audioFile,
        audioUrl: audioUrl.trim() || undefined,
        coverFile,
        coverUrl: coverUrl.trim() || undefined,
        duration: resolvedDuration ?? undefined,
        trackNumber: Number(trackNumber) || 1,
        isPremiumOnly,
      });
      setTrackTitle('');
      setAudioFile(null);
      setAudioUrl('');
      setCoverFile(null);
      setCoverUrl('');
      setDetectedDuration(null);
      setTrackNumber(String(tracks.length + 2));
      setIsPremiumOnly(false);
      if (audioFileInputRef.current) audioFileInputRef.current.value = '';
      if (coverFileInputRef.current) coverFileInputRef.current.value = '';
      setNotice(t('artistStudio.upload.success'));
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || t('artistStudio.upload.error'));
    } finally {
      setUploadingTrack(false);
    }
  };

  const handleDeleteTrack = async (id: string, title: string) => {
    if (!window.confirm(t('artistStudio.tracks.deleteConfirm', { title }))) return;
    setError(null);
    setNotice(null);
    try {
      await artistApi.deleteTrack(id);
      setNotice(t('artistStudio.tracks.deleteSuccess', { title }));
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || t('artistStudio.tracks.deleteError'));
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
      setError(t('artistStudio.playlists.nameRequired'));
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
      setNotice(t('artistStudio.playlists.createSuccess'));
      dispatch(clearHomeData());
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || t('artistStudio.playlists.createError'));
    } finally {
      setCreatingPlaylist(false);
    }
  };

  const handleDeletePlaylist = async (id: string, name: string) => {
    if (!window.confirm(t('artistStudio.playlists.deleteConfirm', { name }))) return;
    setError(null);
    setNotice(null);
    try {
      await artistApi.deletePlaylist(id);
      setNotice(t('artistStudio.playlists.deleteSuccess', { name }));
      dispatch(clearHomeData());
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || t('artistStudio.playlists.deleteError'));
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
      setNotice(t('artistStudio.profile.saveSuccess'));
      await loadAll();
    } catch (err: any) {
      setError(err?.response?.data?.message || t('artistStudio.profile.saveError'));
    } finally {
      setSavingProfile(false);
    }
  };

  const artist = stats?.artist;
  const resolvedAvatarUrl = profile?.avatarUrl || artist?.avatarUrl || '';
  const avatarSrc = resolvedAvatarUrl ? getCoverUrl(resolvedAvatarUrl) : '';

  const durationDisplayValue = detectingDuration
    ? t('artistStudio.upload.durationDetecting')
    : detectedDuration !== null
      ? t('artistStudio.upload.durationDetected', {
          formatted: formatDuration(detectedDuration),
          seconds: detectedDuration,
        })
      : audioFile || audioUrl.trim()
        ? t('artistStudio.upload.durationUnavailable')
        : t('artistStudio.upload.durationPlaceholder');

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.studioIdentity}>
          <div className={styles.studioAvatar}>
            {avatarSrc ? (
              <img src={avatarSrc} alt={artist?.name || t('artistStudio.title')} />
            ) : (
              (artist?.name || profile?.name || 'A').charAt(0).toUpperCase()
            )}
          </div>
          <div>
            <span className={styles.overline}>{t('artistStudio.title')}</span>
            <h1 className={styles.title}>
              {artist?.name || profile?.name || t('artistStudio.title')}
            </h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
              {artist?.isVerified && (
                <span className={`${styles.badge} ${styles.badgeAccent}`}>
                  <Icon name="Check" size={12} /> {t('artistStudio.verifiedArtist')}
                </span>
              )}
              {artist?.genre && <span className={styles.badge}>{artist.genre}</span>}
              <span className={styles.metaLabel} style={{ margin: 0 }}>
                {t('artistStudio.followersCount', {
                  count: (stats?.followersCount ?? 0).toLocaleString(),
                })}
              </span>
            </div>
          </div>
        </div>

        <div className={styles.headerActions}>
          <Link
            to={`/profile/${encodeURIComponent(profile?.username || artist?.username || 'me')}`}
            className={styles.btn}
          >
            <span>{t('artistStudio.publicProfile')}</span>
            <Icon name="ArrowUpRight" size={15} />
          </Link>
          <button type="button" className={styles.btn} onClick={loadAll} disabled={loading}>
            {t('artistStudio.refresh')}
          </button>
        </div>
      </header>

      <nav className={styles.tabs} aria-label={t('artistStudio.sectionsAria')}>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'stats' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('stats')}
        >
          <Icon name="Headphones" size={16} />
          <span>{t('artistStudio.tabs.stats')}</span>
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'tracks' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('tracks')}
        >
          <Icon name="Music" size={16} />
          <span>{t('artistStudio.tabs.tracks', { count: tracks.length })}</span>
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'playlists' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('playlists')}
        >
          <Icon name="Playlist" size={16} />
          <span>{t('artistStudio.tabs.playlists', { count: playlists.length })}</span>
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'moderation' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('moderation')}
        >
          <Icon name="AlertTriangle" size={16} />
          <span>
            Moderation{unreadModCount > 0 ? ` (${unreadModCount})` : ''}
          </span>
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'profile' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('profile')}
        >
          <Icon name="User" size={16} />
          <span>{t('artistStudio.tabs.profile')}</span>
        </button>
      </nav>

      {error && <div className={styles.alertError}>{error}</div>}
      {notice && <div className={styles.alertSuccess}>{notice}</div>}

      {loading && !stats ? (
        <div className={styles.card}>
          <p className={styles.cardSub}>{t('artistStudio.loading')}</p>
        </div>
      ) : (
        <>
          {activeTab === 'stats' && (
            <>
              <section className={styles.kpiGrid} aria-label={t('artistStudio.kpiAria')}>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>{t('artistStudio.kpi.followers')}</span>
                  <span className={`${styles.kpiValue} ${styles.kpiAccent}`}>
                    {(stats?.followersCount ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>{t('artistStudio.kpi.totalPlays')}</span>
                  <span className={styles.kpiValue}>
                    {(stats?.totalPlays ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>{t('artistStudio.kpi.trackLikes')}</span>
                  <span className={styles.kpiValue}>
                    {(stats?.totalLikes ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>{t('artistStudio.kpi.publishedTracks')}</span>
                  <span className={styles.kpiValue}>
                    {(stats?.tracksCount ?? 0).toLocaleString()}
                  </span>
                </div>
                <div className={styles.kpiCard}>
                  <span className={styles.kpiLabel}>{t('artistStudio.kpi.playlists')}</span>
                  <span className={styles.kpiValue}>
                    {(stats?.playlistsCount ?? 0).toLocaleString()}
                  </span>
                </div>
              </section>

              <section className={styles.statsGrid}>
                <div className={styles.card}>
                  <div>
                    <h2 className={styles.cardTitle}>{t('artistStudio.topTracks.title')}</h2>
                    <p className={styles.cardSub}>{t('artistStudio.topTracks.subtitle')}</p>
                  </div>
                  {(stats?.topTracks?.length || 0) === 0 ? (
                    <div className={styles.emptyState}>
                      {t('artistStudio.topTracks.empty')}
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
                                {t('artistStudio.topTracks.meta', {
                                  plays: track.playCount.toLocaleString(),
                                  likes: track.likesCount.toLocaleString(),
                                  duration: formatDuration(track.duration),
                                })}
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
                    <h2 className={styles.cardTitle}>{t('artistStudio.recentFollowers.title')}</h2>
                    <p className={styles.cardSub}>{t('artistStudio.recentFollowers.subtitle')}</p>
                  </div>
                  {(stats?.recentFollowers?.length || 0) === 0 ? (
                    <div className={styles.emptyState}>
                      {t('artistStudio.recentFollowers.empty')}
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
                  <h2 className={styles.cardTitle}>{t('artistStudio.upload.title')}</h2>
                  <p className={styles.cardSub}>{t('artistStudio.upload.subtitle')}</p>
                </div>

                <form className={styles.form} onSubmit={handleUploadTrack}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="track-title">
                      {t('artistStudio.upload.trackTitleLabel')}
                    </label>
                    <input
                      id="track-title"
                      type="text"
                      required
                      placeholder={t('artistStudio.upload.trackTitlePlaceholder')}
                      className={styles.input}
                      value={trackTitle}
                      onChange={(e) => setTrackTitle(e.target.value)}
                    />
                  </div>

                  <div className={styles.formRow}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-audio-file">
                        {t('artistStudio.upload.audioFileLabel')}
                      </label>
                      <input
                        ref={audioFileInputRef}
                        id="track-audio-file"
                        type="file"
                        accept="audio/*"
                        className={styles.input}
                        onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-audio-url">
                        {t('artistStudio.upload.audioUrlLabel')}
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
                        {t('artistStudio.upload.coverFileLabel')}
                      </label>
                      <input
                        ref={coverFileInputRef}
                        id="track-cover-file"
                        type="file"
                        accept="image/*"
                        className={styles.input}
                        onChange={(e) => setCoverFile(e.target.files?.[0] || null)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-cover-url">
                        {t('artistStudio.upload.coverUrlLabel')}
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
                        {t('artistStudio.upload.durationLabel')}
                      </label>
                      <input
                        id="track-duration"
                        type="text"
                        readOnly
                        aria-readonly="true"
                        className={styles.input}
                        value={durationDisplayValue}
                        style={{ opacity: 0.85, cursor: 'default' }}
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="track-number">
                        {t('artistStudio.upload.trackNumberLabel')}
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
                    <span>{t('artistStudio.upload.premiumOnlyLabel')}</span>
                  </label>

                  <div>
                    <button
                      type="submit"
                      className={styles.btnPrimary}
                      disabled={uploadingTrack || detectingDuration}
                    >
                      <Icon name="Plus" size={16} />
                      <span>
                        {uploadingTrack
                          ? t('artistStudio.upload.uploading')
                          : t('artistStudio.upload.publishButton')}
                      </span>
                    </button>
                  </div>
                </form>
              </div>

              <div className={styles.card}>
                <div>
                  <h2 className={styles.cardTitle}>{t('artistStudio.tracks.title')}</h2>
                  <p className={styles.cardSub}>
                    {t('artistStudio.tracks.subtitle', { count: tracks.length })}
                  </p>
                </div>

                {tracks.length === 0 ? (
                  <div className={styles.emptyState}>
                    {t('artistStudio.tracks.empty')}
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
                            {t('artistStudio.topTracks.meta', {
                              plays: track.playCount.toLocaleString(),
                              likes: track.likesCount.toLocaleString(),
                              duration: formatDuration(track.duration),
                            })}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={styles.btnGhost}
                          onClick={() => handlePlayTrack(track)}
                          aria-label={t('artistStudio.tracks.playAria', { title: track.title })}
                        >
                          <Icon name="Play" size={14} />
                        </button>
                        <button
                          type="button"
                          className={styles.btnDanger}
                          onClick={() => handleDeleteTrack(track.id, track.title)}
                        >
                          {t('artistStudio.tracks.deleteButton')}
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
                  <h2 className={styles.cardTitle}>{t('artistStudio.playlists.createTitle')}</h2>
                  <p className={styles.cardSub}>{t('artistStudio.playlists.createSubtitle')}</p>
                </div>

                <form className={styles.form} onSubmit={handleCreatePlaylist}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="playlist-name">
                      {t('artistStudio.playlists.nameLabel')}
                    </label>
                    <input
                      id="playlist-name"
                      type="text"
                      required
                      placeholder={t('artistStudio.playlists.namePlaceholder')}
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
                    <span>{t('artistStudio.playlists.publicLabel')}</span>
                  </label>

                  {tracks.length > 0 && (
                    <div className={styles.field}>
                      <span className={styles.label}>
                        {t('artistStudio.playlists.addTracksLabel', {
                          count: selectedTrackIds.length,
                        })}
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
                      <span>
                        {creatingPlaylist
                          ? t('artistStudio.playlists.creating')
                          : t('artistStudio.playlists.createButton')}
                      </span>
                    </button>
                  </div>
                </form>
              </div>

              <div className={styles.card}>
                <div>
                  <h2 className={styles.cardTitle}>{t('artistStudio.playlists.yourTitle')}</h2>
                  <p className={styles.cardSub}>
                    {t('artistStudio.playlists.yourSubtitle', { count: playlists.length })}
                  </p>
                </div>

                {playlists.length === 0 ? (
                  <div className={styles.emptyState}>
                    {t('artistStudio.playlists.empty')}
                  </div>
                ) : (
                  <div className={styles.playlistGrid}>
                    {playlists.map((pl) => (
                      <div key={pl.id} className={styles.playlistCard}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <strong style={{ color: 'var(--text-primary)' }}>{pl.name}</strong>
                          <span className={`${styles.badge} ${pl.isPublic ? styles.badgeApproved : ''}`}>
                            {pl.isPublic
                              ? t('artistStudio.playlists.publicBadge')
                              : t('artistStudio.playlists.privateBadge')}
                          </span>
                        </div>
                        <span className={styles.trackMeta}>
                          {t('artistStudio.playlists.trackCount', { count: pl.trackCount })}
                        </span>
                        <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                          <Link to={`/playlist/${pl.id}`} className={styles.btnGhost}>
                            {t('artistStudio.playlists.openButton')}
                          </Link>
                          <button
                            type="button"
                            className={styles.btnDanger}
                            onClick={() => handleDeletePlaylist(pl.id, pl.name)}
                          >
                            {t('artistStudio.playlists.deleteButton')}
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
                <h2 className={styles.cardTitle}>{t('artistStudio.profile.title')}</h2>
                <p className={styles.cardSub}>{t('artistStudio.profile.subtitle')}</p>
              </div>

              <form className={styles.form} onSubmit={handleSaveProfile}>
                <div className={styles.formRow}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="edit-artist-name">
                      {t('artistStudio.profile.stageNameLabel')}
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
                      {t('artistStudio.profile.genreLabel')}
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
                    {t('artistStudio.profile.bioLabel')}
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
                    {savingProfile
                      ? t('artistStudio.profile.saving')
                      : t('artistStudio.profile.saveButton')}
                  </button>
                </div>
              </form>
            </div>
          )}

          {activeTab === 'moderation' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <section className={styles.card}>
                <h2 className={styles.cardTitle}>Moderation Notifications</h2>
                <p className={styles.cardSub}>
                  Updates from the Resonance Trust &amp; Safety team regarding your tracks.
                </p>
                {artistNotifications.length === 0 ? (
                  <p className={styles.cardSub} style={{ marginTop: 12 }}>
                    No moderation notifications. All your tracks are in good standing.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                    {artistNotifications.map((notif) => (
                      <div
                        key={notif.id}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          border: '1px solid var(--border-subtle)',
                          background: notif.isRead ? 'var(--bg-tertiary)' : 'rgba(231, 194, 107, 0.08)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          gap: 12,
                        }}
                      >
                        <div>
                          <strong style={{ display: 'block', color: 'var(--text-primary)' }}>
                            {notif.title}
                          </strong>
                          <p style={{ margin: '4px 0', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                            {notif.message}
                          </p>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            {notif.trackTitle ? `Track: ${notif.trackTitle} · ` : ''}
                            {new Date(notif.createdAt).toLocaleString()}
                          </span>
                        </div>
                        {!notif.isRead && (
                          <button
                            type="button"
                            className={styles.btn}
                            onClick={async () => {
                              await reportingApi.markArtistNotificationRead(notif.id).catch(() => {});
                              setArtistNotifications((prev) =>
                                prev.map((n) => (n.id === notif.id ? { ...n, isRead: true } : n)),
                              );
                              setUnreadModCount((c) => Math.max(0, c - 1));
                            }}
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className={styles.card}>
                <h2 className={styles.cardTitle}>Track Moderation Status</h2>
                {artistReports.length === 0 ? (
                  <p className={styles.cardSub} style={{ marginTop: 12 }}>
                    No reports filed on your tracks.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                    {artistReports.map((rep) => (
                      <div
                        key={rep.id}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--bg-tertiary)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 8,
                        }}
                      >
                        <div>
                          <strong style={{ color: 'var(--text-primary)' }}>
                            {rep.track?.title || 'Track'}
                          </strong>
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            Reason: {String(rep.category || '').replace(/_/g, ' ')} · Track state:{' '}
                            <strong>{rep.track?.moderationStatus || 'ACTIVE'}</strong>
                          </div>
                          {rep.resolutionSummary && (
                            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                              Outcome: {rep.resolutionSummary}
                            </div>
                          )}
                        </div>
                        <span
                          style={{
                            alignSelf: 'center',
                            padding: '3px 10px',
                            borderRadius: 999,
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            border: '1px solid var(--border-strong)',
                          }}
                        >
                          {String(rep.status || '').replace(/_/g, ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default ArtistStudioPage;
