import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import styles from './ProtectedRoute.module.css';

/**
 * Guard for the dedicated /moderator workspace.
 * Allows authenticated moderators and administrators only.
 */
export const ModeratorProtectedRoute: React.FC = () => {
  const { profile, loading } = useAuth();

  if (loading) {
    return (
      <div className={styles.loadingContainer}>
        <div className={styles.spinner} />
        <div className={styles.loadingText}>Verifying Moderation Access...</div>
      </div>
    );
  }

  if (!profile || !profile.role || !['moderator', 'admin'].includes(profile.role)) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
};

export default ModeratorProtectedRoute;
