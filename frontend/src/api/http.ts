import axios from 'axios';
import { API_BASE_URL } from '../constants/env';
import { getCookie } from '../utils/cookie';

// Scrub any legacy JWTs left in localStorage from earlier versions
if (typeof window !== 'undefined' && window.localStorage) {
  window.localStorage.removeItem('access_token');
  window.localStorage.removeItem('refresh_token');
}

export const http = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
});

const MUTATING_METHODS = new Set(['post', 'put', 'patch', 'delete']);

// Attach Double-Submit CSRF token header for cookie-authenticated mutating requests.
// Authentication JWTs are carried exclusively via HttpOnly cookies (never localStorage).
http.interceptors.request.use((config) => {
  const method = (config.method || 'get').toLowerCase();
  if (MUTATING_METHODS.has(method)) {
    const csrfToken = getCookie('csrf_token');
    if (csrfToken) {
      config.headers = config.headers || {};
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

let refreshPromise: Promise<boolean> | null = null;

async function executeTokenRefresh(): Promise<boolean> {
  try {
    const csrfToken = getCookie('csrf_token');
    await axios.post(
      `${API_BASE_URL}/auth/refresh`,
      {},
      {
        withCredentials: true,
        headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : undefined,
      },
    );
    return true;
  } catch {
    return false;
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
      originalRequest?.url?.includes('/auth/resend-verification-email') ||
      originalRequest?.url?.includes('/auth/2fa/verify') ||
      originalRequest?.url?.includes('/auth/2fa/recovery');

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

      const refreshed = await refreshPromise;
      if (refreshed) {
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

    if (!originalRequest?.url?.includes('/auth/2fa/')) {
      console.error('API error:', err?.response?.status ?? err?.message);
    }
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
        const camelKey = key.replace(/_([a-z0-9])/g, (_, char) =>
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
