import { http } from './http';
import * as dto from '../types/auth.types';

export const authApi = {
  signup: (data: dto.SignUpRequest): Promise<dto.SignUpResponse> =>
    http.post('/auth/signup', data).then((res) => res.data),

  signin: async (data: dto.SignInRequest): Promise<dto.SignInResponse> => {
    const res = await http.post('/auth/signin', data);
    return res.data;
  },

  logout: () =>
    http
      .post('/auth/logout')
      .then((res) => res.data)
      .catch(() => ({})),

  refresh: (data?: dto.RefreshRequest): Promise<dto.RefreshResponse> =>
    http.post('/auth/refresh', data || {}).then((res) => res.data),

  verifyEmail: (data: { email: string; otp: string }): Promise<any> =>
    http.post('/auth/verify-email', data).then((res) => res.data),

  resendVerificationEmail: (data: dto.ResendVerificationEmailRequest) =>
    http.post('/auth/resend-verification-email', data).then((res) => res.data),

  me: () => http.get('/auth/me').then((res) => res.data),

  profile: () => http.get('/auth/profile').then((res) => res.data),

  getProfileByUsername: (username: string) =>
    http.get(`/auth/profile/${username}`).then((res) => res.data),

  updateProfile: (data: dto.UpdateProfileRequest) =>
    http.put('/auth/profile', data).then((res) => res.data),

  forgotPassword: (
    data: dto.ForgotPasswordRequest,
  ): Promise<dto.ForgotPasswordResponse> =>
    http
      .post('/auth/forgot-password', data)
      .then((res) => res.data as dto.ForgotPasswordResponse),

  resetPassword: (
    data: dto.ResetPasswordRequest,
  ): Promise<dto.ResetPasswordResponse> =>
    http
      .post('/auth/reset-password', data)
      .then((res) => res.data as dto.ResetPasswordResponse),

  // Two-Factor Authentication (TOTP 2FA)
  getTwoFactorStatus: (): Promise<{
    enabled: boolean;
    confirmedAt: string | null;
    enrolledAt: string | null;
    hasPendingSetup?: boolean;
    remainingRecoveryCodes: number;
    hasPassword?: boolean;
  }> => http.get('/auth/2fa/status').then((res) => res.data),

  beginTwoFactorSetup: (): Promise<{
    secret: string;
    manualEntryKey?: string;
    issuer?: string;
    accountName?: string;
    otpauthUri: string;
    qrCodeDataUrl: string;
    qrCodeUrl: string;
  }> => http.post('/auth/2fa/setup').then((res) => res.data),

  verifyTwoFactorSetup: (code: string): Promise<{
    enabled: boolean;
    confirmedAt?: string;
    recoveryCodes: string[];
    remainingRecoveryCodes?: number;
    message?: string;
  }> => http.post('/auth/2fa/verify-setup', { code }).then((res) => res.data),

  verifyTwoFactorTotp: (data: {
    mfaToken?: string;
    code: string;
  }): Promise<dto.SignInResponse> =>
    http.post('/auth/2fa/verify', data).then((res) => res.data),

  verifyTwoFactorRecovery: (data: {
    mfaToken?: string;
    recoveryCode: string;
  }): Promise<dto.SignInResponse> =>
    http.post('/auth/2fa/recovery', data).then((res) => res.data),

  verifyTwoFactorLogin: (data: {
    mfaToken?: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<dto.SignInResponse> =>
    data.recoveryCode
      ? http
          .post('/auth/2fa/recovery', {
            mfaToken: data.mfaToken,
            recoveryCode: data.recoveryCode,
          })
          .then((res) => res.data)
      : http
          .post('/auth/2fa/verify', {
            mfaToken: data.mfaToken,
            code: data.code,
          })
          .then((res) => res.data),

  regenerateRecoveryCodes: (data: {
    password?: string;
    code: string;
  }): Promise<{
    recoveryCodes: string[];
    remainingRecoveryCodes?: number;
    message?: string;
  }> =>
    http.post('/auth/2fa/regenerate-recovery', data).then((res) => res.data),

  disableTwoFactor: (data: {
    password?: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<{ disabled: boolean; enabled?: boolean; message?: string }> =>
    http.post('/auth/2fa/disable', data).then((res) => res.data),

  // OAuth 2.0 / OIDC
  getOAuthProviders: (): Promise<{
    providers: Array<{ provider: string; enabled: boolean }>;
  }> => http.get('/auth/oauth/providers').then((res) => res.data),

  listOAuthAccounts: (): Promise<{
    accounts: Array<{
      id: string;
      provider: string;
      email: string | null;
      displayName: string | null;
      createdAt: string;
    }>;
  }> => http.get('/auth/oauth/accounts').then((res) => res.data),

  startOAuth: (
    provider: 'google' | 'github',
    captchaToken?: string,
  ): Promise<{ provider: string; authorizationUrl: string; state: string }> =>
    http
      .get(`/auth/oauth/${provider}/start`, {
        headers: captchaToken ? { 'X-Turnstile-Token': captchaToken } : undefined,
      })
      .then((res) => res.data),

  startOAuthLink: (
    provider: 'google' | 'github',
  ): Promise<{ provider: string; authorizationUrl: string; state: string }> =>
    http.post(`/auth/oauth/${provider}/link`).then((res) => res.data),

  unlinkOAuth: (provider: string): Promise<{ unlinked: boolean }> =>
    http.delete(`/auth/oauth/${encodeURIComponent(provider)}/unlink`).then((res) => res.data),

  // CAPTCHA public config
  getCaptchaConfig: (): Promise<{
    enabled: boolean;
    provider: string;
    siteKey: string;
    loginFailureThreshold?: number;
  }> => http.get('/auth/captcha/config').then((res) => res.data),
};
