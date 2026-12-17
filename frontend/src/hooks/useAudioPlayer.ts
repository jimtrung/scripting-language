import { useEffect, useRef, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '../store/store';
import { setProgress, setIsPlaying, playNext, setIsLoading, setQueue } from '../store/playerSlice';
import { openPremiumGate } from '../store/uiSlice';
import { useAuth } from './useAuth';
import { getAudioUrl, getCoverUrl } from '../utils/urlUtil';
import { http } from '../api/http';

function createPlaybackSessionId(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  }
  return `sess-${Date.now()}`;
}

const PLAYBACK_SESSION_ID = createPlaybackSessionId();

export function useAudioPlayer(audioRef: React.RefObject<HTMLAudioElement | null>) {
  const isSeeking = useRef(false);
  const dispatch = useDispatch();

  const {
    currentTrack,
    isPlaying,
    volume,
    repeat,
    shuffle,
    progress,
    queue,
    queueIndex,
    autoplay,
    activePlaylistId,
  } = useSelector((state: RootState) => state.player);
  const catalogueTracks = useSelector((state: RootState) => state.homeData.tracks);
  const { profile, user } = useAuth();
  const isPremium = Boolean(
    profile?.isPremium ||
      (profile as any)?.is_premium ||
      user?.isPremium ||
      user?.is_premium,
  );
  const isPremiumRef = useRef(isPremium);

  // Use refs to avoid stale closures in event listeners
  const isPlayingRef = useRef(isPlaying);
  const repeatRef = useRef(repeat);
  const shuffleRef = useRef(shuffle);
  const queueRef = useRef(queue);
  const queueIndexRef = useRef(queueIndex);
  const autoplayRef = useRef(autoplay);
  const currentTrackRef = useRef(currentTrack);
  const activePlaylistIdRef = useRef(activePlaylistId);
  const catalogueTracksRef = useRef(catalogueTracks);
  const lastUpdate = useRef(0);

  // Real playback analytics accumulator (handles seeking, pausing, replaying, skips)
  const playIndexRef = useRef(0);
  const activeListenRef = useRef<{
    trackId: string;
    playlistId: string | null;
    duration: number;
    accumulatedSec: number;
    lastTickAt: number | null;
    lastReportedSec: number;
    qualifiedSent: boolean;
    completedSent: boolean;
  } | null>(null);

  const sendPlaybackEvent = useCallback(
    (
      trackId: string,
      eventType: 'stream_qualified' | 'progress' | 'complete' | 'skip',
      listenDuration: number,
      playbackPosition: number,
      trackDuration: number,
      playlistId: string | null = null,
    ) => {
      if (!trackId) return;
      const mappedType =
        eventType === 'complete'
          ? 'PLAY_COMPLETED'
          : eventType === 'skip'
            ? 'PLAY_SKIPPED'
            : 'PLAY_PROGRESS';
      http
        .post(`/api/tracks/${encodeURIComponent(trackId)}/play-events`, {
          session_id: PLAYBACK_SESSION_ID,
          play_index: playIndexRef.current,
          event_type: mappedType,
          listening_duration: Math.round(listenDuration),
          playback_position: Math.round(playbackPosition),
          track_duration: Math.round(trackDuration),
          ...(playlistId ? { playlist_id: playlistId } : {}),
        })
        .catch(() => {});
    },
    [],
  );

  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { repeatRef.current = repeat; }, [repeat]);
  useEffect(() => { shuffleRef.current = shuffle; }, [shuffle]);
  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { queueIndexRef.current = queueIndex; }, [queueIndex]);
  useEffect(() => { autoplayRef.current = autoplay; }, [autoplay]);
  useEffect(() => { currentTrackRef.current = currentTrack; }, [currentTrack]);
  useEffect(() => { activePlaylistIdRef.current = activePlaylistId; }, [activePlaylistId]);
  useEffect(() => { catalogueTracksRef.current = catalogueTracks; }, [catalogueTracks]);
  useEffect(() => { isPremiumRef.current = isPremium; }, [isPremium]);

  // Define handlers
  const handleTimeUpdate = useCallback(() => {
    if (isSeeking.current || !audioRef.current) return;

    const now = Date.now();
    if (now - lastUpdate.current < 250) return;
    lastUpdate.current = now;

    const audio = audioRef.current;
    if (audio.duration && !isNaN(audio.duration)) {
      const newProgress = (audio.currentTime / audio.duration) * 100;
      dispatch(setProgress(newProgress));

      // Accumulate actual elapsed listening time (immune to seek jumps & pauses)
      const tracker = activeListenRef.current;
      if (tracker && !audio.paused && tracker.trackId === currentTrackRef.current?.id) {
        if (tracker.lastTickAt !== null) {
          const deltaSec = (now - tracker.lastTickAt) / 1000;
          if (deltaSec > 0 && deltaSec < 5) {
            tracker.accumulatedSec += deltaSec;
          }
        }
        tracker.lastTickAt = now;
        const duration = Math.round(audio.duration || tracker.duration || 0);
        tracker.duration = duration;

        const qualifySec =
          duration > 0 && duration < 60 ? Math.max(5, Math.floor(duration * 0.5)) : 30;
        if (!tracker.qualifiedSent && tracker.accumulatedSec >= qualifySec) {
          tracker.qualifiedSent = true;
          tracker.lastReportedSec = tracker.accumulatedSec;
          sendPlaybackEvent(
            tracker.trackId,
            'stream_qualified',
            tracker.accumulatedSec,
            audio.currentTime,
            duration,
            tracker.playlistId,
          );
        } else if (
          tracker.qualifiedSent &&
          tracker.accumulatedSec - tracker.lastReportedSec >= 15
        ) {
          tracker.lastReportedSec = tracker.accumulatedSec;
          sendPlaybackEvent(
            tracker.trackId,
            'progress',
            tracker.accumulatedSec,
            audio.currentTime,
            duration,
            tracker.playlistId,
          );
        }
      }
    }
  }, [dispatch, audioRef, sendPlaybackEvent]);

  const handleTrackEnd = useCallback(() => {
    const tracker = activeListenRef.current;
    if (tracker && !tracker.completedSent) {
      tracker.completedSent = true;
      const duration = Math.round(audioRef.current?.duration || tracker.duration || 0);
      // Report actual accumulated listen time only (never inflate via seek-to-end)
      if (tracker.accumulatedSec >= 1) {
        tracker.lastReportedSec = tracker.accumulatedSec;
        sendPlaybackEvent(
          tracker.trackId,
          'complete',
          tracker.accumulatedSec,
          duration,
          duration,
          tracker.playlistId,
        );
      }
    }

    const currentRepeat = repeatRef.current;
    const currentQueue = queueRef.current;
    const currentIdx = queueIndexRef.current;
    const currentShuffle = shuffleRef.current;
    const isAutoplay = autoplayRef.current;
    const activeTrack = currentTrackRef.current;

    // Repeat single track
    if (currentRepeat === 'one' && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => {});
      return;
    }

    // Advance within existing queue if more tracks remain, shuffle is on, or repeat-all is active
    if (
      currentQueue.length > 1 &&
      (currentIdx < currentQueue.length - 1 || currentShuffle || currentRepeat === 'all')
    ) {
      dispatch(playNext());
      return;
    }

    // Repeat-all on a 1-track queue
    if (currentRepeat === 'all' && currentQueue.length === 1 && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => {});
      return;
    }

    // Autoplay: pick a similar or next track from the catalogue when queue ends
    if (isAutoplay) {
      const pool = catalogueTracksRef.current.filter(
        (tr) =>
          tr.id !== activeTrack?.id &&
          (tr.audioUrl || (tr as any).audio_url) &&
          (isPremiumRef.current || !(tr.isPremiumOnly || (tr as any).is_premium_only)),
      );
      if (pool.length > 0) {
        const sameArtist = activeTrack?.artistId
          ? pool.filter((tr) => tr.artistId === activeTrack.artistId)
          : [];
        const candidates = sameArtist.length > 0 ? sameArtist : pool;
        const nextTrack = candidates[Math.floor(Math.random() * candidates.length)];
        const nextQueue =
          currentQueue.length > 0 ? [...currentQueue, nextTrack] : [nextTrack];
        dispatch(setQueue({ tracks: nextQueue, startIndex: nextQueue.length - 1 }));
        return;
      }
    }

    dispatch(setIsPlaying(false));
  }, [dispatch, audioRef]);

  const handleAudioError = useCallback(() => {
    const audio = audioRef.current;
    if (audio?.error) {
      console.error(
        'Audio Playback Error:',
        `code=${audio.error.code}`,
        audio.error.message,
        audio.src
      );
      dispatch(setIsPlaying(false));
      dispatch(setIsLoading(false));
    }
  }, [dispatch, audioRef]);

  // Initialize and bind events
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    // Do NOT force crossOrigin = 'anonymous' — RustFS buckets without
    // Access-Control-Allow-Origin headers will block <audio> playback otherwise.
    audio.removeAttribute('crossorigin');

    const handleWaiting = () => {
      if (activeListenRef.current) activeListenRef.current.lastTickAt = null;
      dispatch(setIsLoading(true));
    };
    const handlePlaying = () => {
      if (activeListenRef.current) activeListenRef.current.lastTickAt = Date.now();
      dispatch(setIsLoading(false));
    };
    const handlePauseOrSeek = () => {
      const tracker = activeListenRef.current;
      if (!tracker) return;
      tracker.lastTickAt = null;
      if (!tracker.completedSent && tracker.accumulatedSec - tracker.lastReportedSec >= 1) {
        tracker.lastReportedSec = tracker.accumulatedSec;
        sendPlaybackEvent(
          tracker.trackId,
          'progress',
          tracker.accumulatedSec,
          audio.currentTime || 0,
          Math.round(audio.duration || tracker.duration || 0),
          tracker.playlistId,
        );
      }
    };
    const handleCanPlay = () => {
      dispatch(setIsLoading(false));
      if (isPlayingRef.current && audio.paused) {
        audio.play().catch((err) => console.warn('Autoplay prevented:', err.message));
      }
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleTrackEnd);
    audio.addEventListener('error', handleAudioError);
    audio.addEventListener('waiting', handleWaiting);
    audio.addEventListener('playing', handlePlaying);
    audio.addEventListener('pause', handlePauseOrSeek);
    audio.addEventListener('seeking', handlePauseOrSeek);
    audio.addEventListener('canplay', handleCanPlay);
    window.addEventListener('pagehide', handlePauseOrSeek);

    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleTrackEnd);
      audio.removeEventListener('error', handleAudioError);
      audio.removeEventListener('waiting', handleWaiting);
      audio.removeEventListener('playing', handlePlaying);
      audio.removeEventListener('pause', handlePauseOrSeek);
      audio.removeEventListener('seeking', handlePauseOrSeek);
      audio.removeEventListener('canplay', handleCanPlay);
      window.removeEventListener('pagehide', handlePauseOrSeek);
    };
  }, [handleTimeUpdate, handleTrackEnd, handleAudioError, dispatch, audioRef]);

  // Synchronize Source and Playback State
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;

    // Enforce Premium-only track gating: block non-Premium accounts and show upgrade modal
    const isTrackPremium = Boolean(
      currentTrack.isPremiumOnly || (currentTrack as any).is_premium_only,
    );
    if (isTrackPremium && !isPremium) {
      if (!audio.paused) audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (isPlaying) {
        dispatch(setIsPlaying(false));
      }
      dispatch(openPremiumGate(currentTrack));
      return;
    }

    const rawUrl = currentTrack.audioUrl || (currentTrack as any).audio_url;
    const audioUrl = getAudioUrl(rawUrl);

    // 1. Source Sync & track-change skip/flush telemetry
    if (audioUrl && audio.getAttribute('src') !== audioUrl) {
      const prev = activeListenRef.current;
      if (prev && prev.trackId !== currentTrack.id && !prev.completedSent && prev.accumulatedSec >= 1) {
        const isSkip =
          prev.accumulatedSec < 30 &&
          (prev.duration === 0 || prev.accumulatedSec < prev.duration * 0.3);
        sendPlaybackEvent(
          prev.trackId,
          isSkip ? 'skip' : 'progress',
          prev.accumulatedSec,
          audio.currentTime || 0,
          prev.duration,
          prev.playlistId,
        );
      }
      playIndexRef.current += 1;
      activeListenRef.current = {
        trackId: currentTrack.id,
        playlistId: activePlaylistIdRef.current || null,
        duration: Number(currentTrack.duration || 0),
        accumulatedSec: 0,
        lastTickAt: null,
        lastReportedSec: 0,
        qualifiedSent: false,
        completedSent: false,
      };

      audio.src = audioUrl;
      audio.load();

      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artistName || 'Unknown Artist',
          album: 'Music Streaming',
          artwork: [{
            src: getCoverUrl(currentTrack.coverUrl) || 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?q=80&w=512&h=512&auto=format&fit=crop',
            sizes: '512x512',
            type: 'image/jpeg'
          }]
        });
      }
    }

    // 2. Playback State Sync
    if (isPlaying) {
      if (audioUrl && audio.paused) {
        audio.play().catch((err) => {
          // Ignore AbortError caused by rapid track switching while loading
          if (err?.name !== 'AbortError') {
            console.warn('Playback failed:', err?.message || err);
          }
        });
      }
    } else {
      if (activeListenRef.current) {
        activeListenRef.current.lastTickAt = null;
      }
      if (!audio.paused) audio.pause();
    }

    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    }
  }, [currentTrack?.id, currentTrack?.audioUrl, currentTrack?.isPremiumOnly, isPlaying, isPremium, audioRef, dispatch]);

  // Volume Sync
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume / 100;
    }
  }, [volume, audioRef]);

  // Progress Sync (Seeking from external source)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audio.duration || isSeeking.current) return;

    const targetTime = (progress / 100) * audio.duration;
    if (Math.abs(audio.currentTime - targetTime) > 3.0) {
      audio.currentTime = targetTime;
    }
  }, [progress, audioRef]);

  // Cross-Tab Playback Sync
  useEffect(() => {
    const channel = new BroadcastChannel('music_streaming_player');

    channel.onmessage = (event) => {
      if (event.data.type === 'PLAYING_START') {
        if (isPlaying) {
          dispatch(setIsPlaying(false));
        }
      }
    };

    if (isPlaying) {
      channel.postMessage({ type: 'PLAYING_START' });
    }

    return () => channel.close();
  }, [isPlaying, dispatch]);

  const seekTo = (percentage: number) => {
    if (audioRef.current && audioRef.current.duration) {
      isSeeking.current = true;
      audioRef.current.currentTime = (percentage / 100) * audioRef.current.duration;
      dispatch(setProgress(percentage));
      setTimeout(() => { isSeeking.current = false; }, 200);
    }
  };

  return { seekTo };
}
