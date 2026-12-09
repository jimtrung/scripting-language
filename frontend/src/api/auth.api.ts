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
};
