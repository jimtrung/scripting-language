import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { setCookie } from '../../utils/cookie';
import AuthLayout from '../../components/common/AuthLayout';
import FormField from '../../components/common/FormField/FormField';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import styles from './SigninPage.module.css';

const RESEND_COOLDOWN = 60;

const VerifyEmailPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const initialEmail =
    (location.state as any)?.email || searchParams.get('email') || '';

  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(
    initialEmail
      ? `We sent a 6-digit verification code to ${initialEmail}.`
      : null,
  );
  const [cooldown, setCooldown] = useState(initialEmail ? RESEND_COOLDOWN : 0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleVerify = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    const trimmedEmail = email.trim();
    const trimmedOtp = otp.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!/^\d{6}$/.test(trimmedOtp)) {
      setError('Please enter the 6-digit OTP code from your email.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await authApi.verifyEmail({
        email: trimmedEmail,
        otp: trimmedOtp,
      });

      const accessToken = res?.accessToken || res?.access_token;
      const refreshToken = res?.refreshToken || res?.refresh_token;

      if (accessToken) {
        setCookie('access_token', accessToken, 2);
        localStorage.setItem('access_token', accessToken);
      }
      if (refreshToken) {
        setCookie('refresh_token', refreshToken, 168);
        localStorage.setItem('refresh_token', refreshToken);
      }

      if (accessToken) {
        navigate('/');
      } else {
        navigate('/signin');
      }
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          'Invalid or expired verification code. Please try again.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter your email address first.');
      return;
    }
    setError(null);
    setInfo(null);
    try {
      const res = await authApi.resendVerificationEmail({ email: trimmedEmail });
      setInfo(res?.message || 'A new verification code has been sent.');
      setCooldown(RESEND_COOLDOWN);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          'Could not resend verification code. Please try again later.',
      );
    }
  };

  return (
    <AuthLayout
      overline="EMAIL VERIFICATION"
      title="Verify your account"
      subtitle="Enter the 6-digit OTP sent to your email to activate your account."
      footer={
        <p className={styles.footerLine}>
          Already verified?{' '}
          <Link to="/signin" className={styles.inlineLink}>
            Sign in
          </Link>
        </p>
      }
    >
      {error && (
        <div className={styles.errorSummary}>
          <Alert variant="error">{error}</Alert>
        </div>
      )}
      {info && (
        <div className={styles.errorSummary}>
          <Alert variant="success">{info}</Alert>
        </div>
      )}

      <form className={styles.form} onSubmit={handleVerify} noValidate>
        <FormField
          id="verify-email"
          name="email"
          type="email"
          label="Email"
          icon="Mail"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <FormField
          id="verify-otp"
          name="otp"
          type="text"
          label="6-Digit OTP Code"
          icon="Lock"
          placeholder="123456"
          maxLength={6}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
          required
        />

        <Button type="submit" fullWidth disabled={isLoading}>
          {isLoading ? 'Verifying...' : 'Verify Email'}
        </Button>

        <Button
          type="button"
          variant="outline"
          fullWidth
          disabled={cooldown > 0}
          onClick={handleResend}
        >
          {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend verification code'}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default VerifyEmailPage;
