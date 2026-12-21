export interface SignUpRequest {
  username: string;
  email: string;
  password: string;
  captchaToken?: string;
}

export interface SignUpResponse {
  accessToken?: string;
  refreshToken?: string;
  user?: any;
}

export interface SignInRequest {
  username: string;
  password: string;
  captchaToken?: string;
}

export interface SignInResponse {
  accessToken: string;
  refreshToken?: string;
  user?: any;
}

export interface RefreshRequest {
  refreshToken?: string;
}

export interface RefreshResponse {
  accessToken: string;
  refreshToken?: string;
  user?: any;
}

export interface ResendVerificationEmailRequest {
  email: string;
  captchaToken?: string;
}

export interface UpdateProfileRequest {
  name?: string;
  bio?: string;
  avatar?: any;
}

export interface ForgotPasswordRequest {
  email: string;
  captchaToken?: string;
}

export interface ForgotPasswordResponse {
  message: string;
  resetToken?: string;
  resetUrl?: string;
}

export interface ResetPasswordRequest {
  token: string;
  password: string;
  captchaToken?: string;
}

export interface ResetPasswordResponse {
  message: string;
}
