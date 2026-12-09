import { useEffect, useState } from 'react';
import { authApi } from '../api/auth.api';
import { Profile } from '../types/profile.types';
import { getCoverUrl } from '../utils/urlUtil';
import { normalizeProfile } from '../utils/profile';
import {
  getCookie,
  setCookie,
  deleteCookie,
  isTokenExpired,
} from '../utils/cookie';

// Shared in-memory session cache so navigating to /profile/me renders instantly
// instead of waiting for redundant /auth/profile + /auth/me round-trips.
let cachedUser: any = null;
let cachedProfile: Profile | null = null;

export const useAuth = () => {
  const [loading, setLoading] = useState(!cachedProfile);
  const [user, setUser] = useState<any>(cachedUser);
  const [profile, setProfile] = useState<Profile | null>(cachedProfile);

  const signup = async (username: string, email: string, password: string) => {
    const res = await authApi.signup({ username, email, password });
    if (res?.accessToken) {
      setCookie('access_token', res.accessToken, 2);
      localStorage.setItem('access_token', res.accessToken);
    }
    if (res?.refreshToken) {
      setCookie('refresh_token', res.refreshToken, 168);
      localStorage.setItem('refresh_token', res.refreshToken);
    }
    return res;
  };

  const signin = async (username: string, password: string) => {
    const res = await authApi.signin({ username, password });
    if (res?.accessToken) {
      setCookie('access_token', res.accessToken, 2);
      localStorage.setItem('access_token', res.accessToken);
    }
    if (res?.refreshToken) {
      setCookie('refresh_token', res.refreshToken, 168);
      localStorage.setItem('refresh_token', res.refreshToken);
    }
    const [profileData] = await Promise.all([getProfile(), getMe()]);
    return profileData;
  };

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      deleteCookie('access_token');
      deleteCookie('refresh_token');
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      cachedUser = null;
      cachedProfile = null;
      setUser(null);
      setProfile(null);
    }
  };

  const resolveProfileAvatar = (raw: any, bustCache = false) => {
    const normalized = normalizeProfile(raw);
    if (!normalized) return null;
    if (normalized.avatarUrl) {
      let resolved = getCoverUrl(normalized.avatarUrl) || normalized.avatarUrl;
      if (bustCache && resolved.startsWith('http')) {
        const sep = resolved.includes('?') ? '&' : '?';
        resolved = `${resolved}${sep}v=${Date.now()}`;
      }
      normalized.avatarUrl = resolved;
    }
    return normalized as Profile;
  };

  const getProfile = async (bustCache = false) => {
    const profileData = await authApi.profile();
    const normalized = resolveProfileAvatar(profileData, bustCache);
    if (normalized) {
      cachedProfile = normalized;
      setProfile(normalized);
      return normalized;
    }
    return null;
  };

  const updateProfile = async (name?: string, avatar?: any) => {
    const profileData = await authApi.updateProfile({ name, avatar });
    const normalized = resolveProfileAvatar(profileData, true);
    if (normalized) {
      cachedProfile = normalized;
      setProfile(normalized);
    }
    return normalized;
  };

  const getMe = async () => {
    const userData = await authApi.me();
    cachedUser = userData;
    setUser(userData);
  };

  const refresh = async () => {
    const refreshToken =
      getCookie('refresh_token') ||
      localStorage.getItem('refresh_token') ||
      undefined;
    const res = await authApi.refresh({ refreshToken });
    if (res?.accessToken) {
      setCookie('access_token', res.accessToken, 2);
      localStorage.setItem('access_token', res.accessToken);
      if (res?.refreshToken) {
        setCookie('refresh_token', res.refreshToken, 168);
        localStorage.setItem('refresh_token', res.refreshToken);
      }
      return res.accessToken;
    }
    return null;
  };

  const forgotPassword = async (email: string) => {
    return await authApi.forgotPassword({ email });
  };

  const resetPassword = async (token: string, password: string) => {
    return await authApi.resetPassword({ token, password });
  };

  useEffect(() => {
    const initAuth = async () => {
      try {
        let token =
          getCookie('access_token') || localStorage.getItem('access_token');

        // If access token is missing or expired, search for refresh token
        if (!token || isTokenExpired(token)) {
          const refreshToken =
            getCookie('refresh_token') ||
            localStorage.getItem('refresh_token');

          if (refreshToken && !isTokenExpired(refreshToken)) {
            const res = await authApi.refresh({ refreshToken });
            if (res?.accessToken) {
              setCookie('access_token', res.accessToken, 2);
              localStorage.setItem('access_token', res.accessToken);
              if (res?.refreshToken) {
                setCookie('refresh_token', res.refreshToken, 168);
                localStorage.setItem('refresh_token', res.refreshToken);
              }
              token = res.accessToken;
            }
          } else {
            // Neither access token nor refresh token is valid
            deleteCookie('access_token');
            deleteCookie('refresh_token');
            localStorage.removeItem('access_token');
            localStorage.removeItem('refresh_token');
            token = null;
          }
        }

        if (token) {
          await Promise.all([getProfile(), getMe()]);
        }
      } catch (error) {
        console.error('Auth initialization failed:', error);
      } finally {
        setLoading(false);
      }
    };

    initAuth();
  }, []);

  return {
    loading,
    user,
    profile,
    isAuthenticated: profile,
    signup,
    signin,
    logout,
    getProfile,
    updateProfile,
    refresh,
    forgotPassword,
    resetPassword,
  };
};
