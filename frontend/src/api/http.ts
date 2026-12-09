import axios from 'axios';
import { API_BASE_URL } from '../constants/env';
import {
  getCookie,
  setCookie,
  deleteCookie,
  isTokenExpired,
} from '../utils/cookie';

export const http = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
});

// Interceptor makes sure to send access_token from cookie or localStorage in the request
http.interceptors.request.use((config) => {
  const token =
    getCookie('access_token') || localStorage.getItem('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

async function executeTokenRefresh(): Promise<string | null> {
  const refreshToken =
    getCookie('refresh_token') || localStorage.getItem('refresh_token');

  // Check if refresh token is present and valid
  if (!refreshToken || isTokenExpired(refreshToken)) {
    deleteCookie('access_token');
    deleteCookie('refresh_token');
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    return null;
  }

  try {
    const response = await axios.post(
      `${API_BASE_URL}/auth/refresh`,
      { refreshToken, refresh_token: refreshToken },
      { withCredentials: true },
    );

    const data = response.data || {};
    const newAccessToken = data.access_token || data.accessToken;
    const newRefreshToken =
      data.refresh_token || data.refreshToken || refreshToken;

    if (newAccessToken) {
      setCookie('access_token', newAccessToken, 2); // 2 hours
      localStorage.setItem('access_token', newAccessToken);

      if (newRefreshToken) {
        setCookie('refresh_token', newRefreshToken, 168); // 168 hours
        localStorage.setItem('refresh_token', newRefreshToken);
      }

      return newAccessToken;
    }
    return null;
  } catch {
    deleteCookie('access_token');
    deleteCookie('refresh_token');
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    return null;
  }
}

http.interceptors.response.use(
  (res) => {
    res.data = camilizeKeys(res.data);
    return res;
  },
  async (err) => {
    const originalRequest = err.config;

    const isAuthEndpoint =
      originalRequest?.url?.includes('/auth/signin') ||
      originalRequest?.url?.includes('/auth/signup') ||
      originalRequest?.url?.includes('/auth/login') ||
      originalRequest?.url?.includes('/auth/refresh') ||
      originalRequest?.url?.includes('/auth/forgot-password') ||
      originalRequest?.url?.includes('/auth/reset-password') ||
      originalRequest?.url?.includes('/auth/verify-email') ||
      originalRequest?.url?.includes('/auth/resend-verification-email');

    if (
      err.response?.status === 401 &&
      !originalRequest?._retry &&
      !isAuthEndpoint
    ) {
      originalRequest._retry = true;

      if (!refreshPromise) {
        refreshPromise = executeTokenRefresh().finally(() => {
          refreshPromise = null;
        });
      }

      const newToken = await refreshPromise;
      if (newToken) {
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return http(originalRequest);
      }

      // If refresh failed or was invalid, redirect to signin if not on an auth route
      if (typeof window !== 'undefined') {
        const isPublicAuthPage =
          window.location.pathname.startsWith('/signin') ||
          window.location.pathname.startsWith('/signup') ||
          window.location.pathname.startsWith('/forgot-password') ||
          window.location.pathname.startsWith('/reset-password') ||
          window.location.pathname.startsWith('/verify-email');

        if (!isPublicAuthPage) {
          window.location.href = '/signin';
        }
      }
    }

    console.error('API error:', err);
    return Promise.reject(err);
  },
);

function camilizeKeys(data: any): any {
  if (Array.isArray(data)) {
    return data.map(camilizeKeys);
  }
  if (data !== null && typeof data === 'object') {
    return Object.keys(data).reduce(
      (acc, key) => {
        const camelKey = key.replace(/_([a-z])/g, (_, char) =>
          char.toUpperCase(),
        );
        acc[camelKey] = camilizeKeys(data[key]);
        return acc;
      },
      {} as any,
    );
  }
  return data;
}
