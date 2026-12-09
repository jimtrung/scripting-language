import React from 'react';
import { Routes, Route } from 'react-router-dom';
import Layout from '@/components/Layout/Layout';
import HomePage from '@/pages/Home/HomePage';
import SearchPage from '@/pages/Search/SearchPage';
import LibraryPage from '@/pages/Library/LibraryPage';
import PlaylistPage from '@/pages/Playlist/PlaylistPage';
import SigninPage from '@/pages/Auth/SigninPage';
import ProfilePage from '@/pages/Profile/ProfilePage';
import SettingsPage from '@/pages/Settings/SettingsPage';
import SignupPage from '@/pages/Auth/SignupPage';
import ForgotPasswordPage from '@/pages/Auth/ForgotPasswordPage';
import ResetPasswordPage from '@/pages/Auth/ResetPasswordPage';
import VerifyEmailPage from '@/pages/Auth/VerifyEmailPage';
import AdminPage from '@/pages/Admin/AdminPage';
import PremiumPage from '@/pages/Premium/PremiumPage';
import CheckoutPage from '@/pages/Premium/CheckoutPage';
import SubscriptionPage from '@/pages/Premium/SubscriptionPage';
import { ProtectedRoute } from './guards/ProtectedRoute';
import { AdminProtectedRoute } from './guards/AdminProtectedRoute';

/**
 * Main Application Routing
 */
export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      {/* Standalone authentication routes (no shell layout) */}
      <Route path="/signin" element={<SigninPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />

      {/* Authenticated user routes inside main app layout */}
      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/library/liked" element={<LibraryPage />} />
          <Route path="/playlist/:id" element={<PlaylistPage />} />
          <Route path="/profile/:username" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/premium" element={<PremiumPage />} />
          <Route path="/premium/checkout" element={<CheckoutPage />} />
          <Route path="/subscription" element={<SubscriptionPage />} />
        </Route>

        {/* Protected administrator routes */}
        <Route element={<AdminProtectedRoute />}>
          <Route path="/admin" element={<AdminPage />} />
        </Route>
      </Route>
    </Routes>
  );
};

export default AppRoutes;
