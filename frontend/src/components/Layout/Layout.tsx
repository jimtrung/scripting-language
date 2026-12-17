import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import type { RootState } from '../../store/store';
import { useAudioPlayer } from '../../hooks';
import { togglePlay, setProgress } from '../../store/playerSlice';
import { setLikedSongIds } from '../../store/uiSlice';
import { trackApi } from '../../api/track.api';
import Sidebar from './Sidebar';
import MobileNav from './MobileNav';
import PlayerBar from '../Player/PlayerBar';
import ExpandedPlayer from '../Player/ExpandedPlayer';
import ContextMenu from '../Shared/ContextMenu';
import PremiumUpgradeModal from '../Premium/PremiumUpgradeModal';
import ReportTrackModal from '../Shared/ReportTrackModal';
import { useMessagingRealtime } from '../../hooks/useMessagingRealtime';
import styles from './Layout.module.css';

const Layout = () => {
  const location = useLocation();
  const isFullBleedPage = location.pathname.startsWith('/messages');
  const audioRef = useRef<HTMLAudioElement>(null);
  useAudioPlayer(audioRef);
  useMessagingRealtime();

  const isExpanded = useSelector((state: RootState) => state.player.isExpanded);
  const contextMenu = useSelector((state: RootState) => state.ui.contextMenu);
  const { currentTrack, progress } = useSelector((state: RootState) => state.player);
  const dispatch = useDispatch();

  const progressRef = useRef(progress);
  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  // Hydrate liked track IDs from backend PostgreSQL favorites
  useEffect(() => {
    trackApi
      .getFavorites()
      .then((favs) => {
        if (Array.isArray(favs)) {
          dispatch(setLikedSongIds(favs.map((t) => t.id)));
        }
      })
      .catch(() => {});
  }, [dispatch]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (!currentTrack) return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          dispatch(togglePlay());
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (currentTrack?.duration) {
            const skipAmount = (5 / currentTrack.duration) * 100;
            const newProgress = Math.min(progressRef.current + skipAmount, 100);
            dispatch(setProgress(newProgress));
          }
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (currentTrack?.duration) {
            const skipAmount = (5 / currentTrack.duration) * 100;
            const newProgress = Math.max(progressRef.current - skipAmount, 0);
            dispatch(setProgress(newProgress));
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentTrack, dispatch]);

  return (
    <div className={styles.appLayout}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {/* Sidebar */}
      <aside className={styles.sidebarArea}>
        <Sidebar />
      </aside>

      {/* Main Content */}
      <main
        id="main-content"
        tabIndex={-1}
        className={`${styles.mainArea} ${isFullBleedPage ? styles.mainAreaFull : ''}`}
      >
        <div
          className={
            isFullBleedPage ? styles.contentWrapperFull : styles.contentWrapper
          }
        >
          <Outlet />
        </div>
      </main>

      {/* Player Bar */}
      {currentTrack && (
        <footer className={styles.playerArea}>
          <PlayerBar />
        </footer>
      )}

      {/* Mobile Bottom Navigation */}
      <div className={styles.mobileNavArea}>
        <MobileNav />
      </div>

      {isExpanded && <ExpandedPlayer />}

      {/* Context Menu */}
      {contextMenu.isOpen && <ContextMenu />}

      {/* Premium Exclusive Upgrade Gate Modal */}
      <PremiumUpgradeModal />

      {/* Music Track Report Modal */}
      <ReportTrackModal />

      {/* Global Audio Element */}
      <audio ref={audioRef} style={{ display: 'none' }} />
    </div>
  );
};

export default Layout;
