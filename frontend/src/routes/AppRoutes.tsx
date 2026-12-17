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
import AdminLayout from '@/pages/Admin/AdminLayout';
import AdminDashboardPage from '@/pages/Admin/AdminDashboardPage';
import AdminAnalyticsPage from '@/pages/Admin/AdminAnalyticsPage';
import AdminUsersPage from '@/pages/Admin/AdminUsersPage';
import AdminArtistsPage from '@/pages/Admin/AdminArtistsPage';
import AdminMusicPage from '@/pages/Admin/AdminMusicPage';
import AdminTrackDetailPage from '@/pages/Admin/AdminTrackDetailPage';
import AdminPlaylistsPage from '@/pages/Admin/AdminPlaylistsPage';
import AdminPlaylistDetailPage from '@/pages/Admin/AdminPlaylistDetailPage';
import AdminAuditLogsPage from '@/pages/Admin/AdminAuditLogsPage';
import AdminArtistApplicationsPage from '@/pages/Admin/AdminArtistApplicationsPage';
import AdminMusicReportsPage from '@/pages/Admin/AdminMusicReportsPage';
import AdminPremiumSection from '@/pages/Admin/AdminPremiumSection';
import AdminDiscountsPage from '@/pages/Admin/AdminDiscountsPage';
import AdminBackupsPage from '@/pages/Admin/AdminBackupsPage';
import PremiumPage from '@/pages/Premium/PremiumPage';
import CheckoutPage from '@/pages/Premium/CheckoutPage';
import SubscriptionPage from '@/pages/Premium/SubscriptionPage';
import BecomeArtistPage from '@/pages/Artist/BecomeArtistPage';
import ArtistStudioPage from '@/pages/Artist/ArtistStudioPage';
import MessagesPage from '@/pages/Messages/MessagesPage';
import ArtistAnalyticsPage from '@/pages/Artist/ArtistAnalyticsPage';
import { ProtectedRoute } from './guards/ProtectedRoute';
import { AdminProtectedRoute } from './guards/AdminProtectedRoute';
import { ArtistProtectedRoute } from './guards/ArtistProtectedRoute';
import { ListenerProtectedRoute } from './guards/ListenerProtectedRoute';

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
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/messages/:conversationId" element={<MessagesPage />} />
          <Route path="/profile/:username" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/premium" element={<PremiumPage />} />
          <Route path="/premium/checkout" element={<CheckoutPage />} />
          <Route path="/subscription" element={<SubscriptionPage />} />
          <Route element={<ListenerProtectedRoute />}>
            <Route path="/become-artist" element={<BecomeArtistPage />} />
          </Route>
          <Route element={<ArtistProtectedRoute />}>
            <Route path="/artist/studio" element={<ArtistStudioPage />} />
            <Route path="/artist/analytics" element={<ArtistAnalyticsPage section="overview" />} />
            <Route path="/artist/analytics/tracks" element={<ArtistAnalyticsPage section="tracks" />} />
            <Route
              path="/artist/analytics/tracks/:trackId"
              element={<ArtistAnalyticsPage section="track-detail" />}
            />
            <Route
              path="/artist/analytics/engagement"
              element={<ArtistAnalyticsPage section="engagement" />}
            />
          </Route>
        </Route>

        {/* Protected administrator & moderator routes */}
        <Route element={<AdminProtectedRoute allowedRoles={['admin', 'moderator']} />}>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="artist-applications" element={<AdminArtistApplicationsPage />} />
            <Route path="music-reports" element={<AdminMusicReportsPage />} />
            <Route
              element={
                <AdminProtectedRoute
                  allowedRoles={['admin']}
                  redirectTo="/admin/artist-applications"
                />
              }
            >
              <Route index element={<AdminDashboardPage />} />
              <Route path="analytics" element={<AdminAnalyticsPage />} />
              <Route path="users" element={<AdminUsersPage />} />
              <Route path="artists" element={<AdminArtistsPage />} />
              <Route path="music" element={<AdminMusicPage />} />
              <Route path="tracks/:id" element={<AdminTrackDetailPage />} />
              <Route path="playlists" element={<AdminPlaylistsPage />} />
              <Route path="playlists/:id" element={<AdminPlaylistDetailPage />} />
              <Route path="premium" element={<AdminPremiumSection />} />
              <Route path="discounts" element={<AdminDiscountsPage />} />
              <Route path="backups" element={<AdminBackupsPage />} />
              <Route path="audit-logs" element={<AdminAuditLogsPage />} />
            </Route>
          </Route>
        </Route>
      </Route>
    </Routes>
  );
};

export default AppRoutes;
