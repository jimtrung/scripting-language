import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import styles from './ProtectedRoute.module.css';

/**
 * Protects listener-only routes (such as /become-artist).
 * Redirects artists to /artist/studio and other non-listener roles to /.
 */
export const ListenerProtectedRoute: React.FC = () => {
  const { profile, loading } = useAuth();

  if (loading) {
    return (
      <div className={styles.loadingContainer}>
        <div className={styles.spinner}></div>
        <div className={styles.loadingText}>Verifying Access...</div>
      </div>
    );
  }

  if (!profile) {
    return <Navigate to="/" replace />;
  }

  if (profile.role === 'artist') {
    return <Navigate to="/artist/studio" replace />;
  }

  if (profile.role !== 'listener') {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
};

export default ListenerProtectedRoute;
