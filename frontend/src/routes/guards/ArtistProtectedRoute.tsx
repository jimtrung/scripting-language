import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import styles from './ProtectedRoute.module.css';

/**
 * Protects Artist Studio routes; redirects non-artists to /become-artist.
 */
export const ArtistProtectedRoute: React.FC = () => {
  const { profile, loading } = useAuth();

  if (loading) {
    return (
      <div className={styles.loadingContainer}>
        <div className={styles.spinner}></div>
        <div className={styles.loadingText}>Verifying Artist Access...</div>
      </div>
    );
  }

  if (!profile || (profile.role !== 'artist' && profile.role !== 'admin')) {
    return <Navigate to={profile?.role === 'listener' ? '/become-artist' : '/'} replace />;
  }

  return <Outlet />;
};

export default ArtistProtectedRoute;
