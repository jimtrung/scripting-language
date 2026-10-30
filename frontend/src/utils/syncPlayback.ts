/**
 * Synchronizes HTMLAudioElement playback state with application state
 */
export function syncPlayback(audio: HTMLAudioElement, isPlaying: boolean): void {
  if (isPlaying) {
    if (audio.paused && audio.readyState >= 2) {
      audio.play().catch(() => {});
    }
  } else {
    if (!audio.paused) {
      audio.pause();
    }
  }
}

