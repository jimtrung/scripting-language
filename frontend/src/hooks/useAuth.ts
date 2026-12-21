import { useEffect, useState } from 'react';
import { authApi } from '../api/auth.api';
import { Profile } from '../types/profile.types';
import { getCoverUrl } from '../utils/urlUtil';
import { normalizeProfile } from '../utils/profile';
import { store } from '../store/store';
import { clearHomeData } from '../store/homeDataSlice';

// Shared in-memory session cache so navigating to /profile/me renders instantly.
// Authentication tokens live exclusively in backend-managed HttpOnly cookies.
let cachedUser: any = null;
let cachedProfile: Profile | null = null;
const profileListeners = new Set<(next: Profile | null) => void>();

function notifyProfile(next: Profile | null) {
  cachedProfile = next;
  profileListeners.forEach((listener) => listener(next));
}

export const useAuth = () => {
  const [loading, setLoading] = useState(!cachedProfile);
  const [user, setUser] = useState<any>(cachedUser);
  const [profile, setProfile] = useState<Profile | null>(cachedProfile);

  useEffect(() => {
    profileListeners.add(setProfile);
    return () => {
      profileListeners.delete(setProfile);
    };
  }, []);

  const signup = async (
    username: string,
    email: string,
    password: string,
    captchaToken?: string,
  ) => {
    return authApi.signup({ username, email, password, captchaToken });
  };

  const signin = async (
    username: string,
    password: string,
    captchaToken?: string,
  ) => {
    const res: any = await authApi.signin({ username, password, captchaToken });
    if (res?.requiresTwoFactor && res?.mfaToken) {
      return {
        requiresTwoFactor: true,
        mfaToken: res.mfaToken,
      } as any;
    }
    const [profileData] = await Promise.all([getProfile(), getMe()]);
    store.dispatch(clearHomeData());
    return profileData;
  };

  const verifyTwoFactorLogin = async (
    mfaToken: string | undefined,
    payload: { code?: string; recoveryCode?: string },
  ) => {
    await authApi.verifyTwoFactorLogin({ mfaToken, ...payload });
    const [profileData] = await Promise.all([getProfile(), getMe()]);
    store.dispatch(clearHomeData());
    return profileData;
  };

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      cachedUser = null;
      setUser(null);
      notifyProfile(null);
      store.dispatch(clearHomeData());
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
      notifyProfile(normalized);
      return normalized;
    }
    return null;
  };

  const updateProfile = async (name?: string, avatar?: any, bio?: string) => {
    const profileData = await authApi.updateProfile({ name, bio, avatar });
    const normalized = resolveProfileAvatar(profileData, true);
    if (normalized) {
      notifyProfile(normalized);
    }
    return normalized;
  };

  const patchCachedProfile = (patch: Partial<Profile>) => {
    if (!cachedProfile) return;
    notifyProfile({ ...cachedProfile, ...patch });
  };

  const getMe = async () => {
    const userData = await authApi.me();
    cachedUser = userData;
    setUser(userData);
  };

  const refresh = async () => {
    await authApi.refresh();
    return true;
  };

  const forgotPassword = async (email: string, captchaToken?: string) => {
    return await authApi.forgotPassword({ email, captchaToken });
  };

  const resetPassword = async (
    token: string,
    password: string,
    captchaToken?: string,
  ) => {
    return await authApi.resetPassword({ token, password, captchaToken });
  };

  useEffect(() => {
    const initAuth = async () => {
      if (cachedProfile && cachedUser) {
        setLoading(false);
        return;
      }
      try {
        await Promise.all([getProfile(), getMe()]);
      } catch {
        // Unauthenticated or expired session — HttpOnly cookie refresh already attempted by interceptor
        cachedUser = null;
        setUser(null);
        notifyProfile(null);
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
    verifyTwoFactorLogin,
    logout,
    getProfile,
    updateProfile,
    patchCachedProfile,
    refresh,
    forgotPassword,
    resetPassword,
  };
};
