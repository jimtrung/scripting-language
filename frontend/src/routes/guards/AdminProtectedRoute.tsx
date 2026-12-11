import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import styles from './ProtectedRoute.module.css';

interface AdminProtectedRouteProps {
  allowedRoles?: ('admin' | 'moderator')[];
  redirectTo?: string;
}

/**
 * Wrapper component for routes requiring admin or moderator privileges.
 */
export const AdminProtectedRoute: React.FC<AdminProtectedRouteProps> = ({
  allowedRoles = ['admin', 'moderator'],
  redirectTo = '/',
}) => {
  const { profile, loading } = useAuth();

  if (loading) {
    return (
      <div className={styles.loadingContainer}>
        <div className={styles.spinner}></div>
        <div className={styles.loadingText}>Verifying Access...</div>
      </div>
    );
  }

  if (!profile || !profile.role || !allowedRoles.includes(profile.role as any)) {
    return <Navigate to={redirectTo} replace />;
  }

  return <Outlet />;
};

export default AdminProtectedRoute;
