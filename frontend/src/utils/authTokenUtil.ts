/**
 * Authentication tokens are managed exclusively via backend HttpOnly cookies.
 * Storing JWTs in localStorage is intentionally disabled to mitigate XSS token theft.
 */
export const saveAccessToken = (_token: string): void => {
  // No-op: access_token is stored in HttpOnly cookie by the backend
};

export const saveRefreshToken = (_token: string): void => {
  // No-op: refresh_token is stored in HttpOnly cookie by the backend
};

export const getAccessToken = (): string | null => null;

export const getRefreshToken = (): string | null => null;

export const deleteAccessToken = (): void => {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem('access_token');
  }
};

export const deleteRefreshToken = (): void => {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem('refresh_token');
  }
};

export const clearTokens = (): void => {
  deleteAccessToken();
  deleteRefreshToken();
};
