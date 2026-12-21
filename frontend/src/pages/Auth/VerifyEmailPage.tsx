import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { authApi } from '../../api/auth.api';
import AuthLayout from '../../components/common/AuthLayout';
import FormField from '../../components/common/FormField/FormField';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from '../../components/common/TurnstileWidget';
import styles from './SigninPage.module.css';

const RESEND_COOLDOWN = 60;

const VerifyEmailPage = () => {
  const { t } = useTranslation();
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
    initialEmail ? t('verifyEmail.sentTo', { email: initialEmail }) : null,
  );
  const [cooldown, setCooldown] = useState(initialEmail ? RESEND_COOLDOWN : 0);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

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
      setError(t('verifyEmail.invalidEmail'));
      return;
    }
    if (!/^\d{6}$/.test(trimmedOtp)) {
      setError(t('verifyEmail.invalidOtp'));
      return;
    }

    setIsLoading(true);
    try {
      const res = await authApi.verifyEmail({
        email: trimmedEmail,
        otp: trimmedOtp,
      });

      const hasSession = Boolean(res?.accessToken || res?.access_token || res?.verified);
      navigate(hasSession ? '/' : '/signin');
    } catch (err: any) {
      setError(err?.response?.data?.message || t('verifyEmail.verifyFailed'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError(t('verifyEmail.enterEmailFirst'));
      return;
    }
    if (captchaEnabled && !captchaToken) {
      setCaptchaError('Please complete the human verification challenge before resending.');
      return;
    }
    setCaptchaError(null);
    setError(null);
    setInfo(null);
    try {
      const res = await authApi.resendVerificationEmail({
        email: trimmedEmail,
        captchaToken: captchaToken || undefined,
      });
      setInfo(res?.message || t('verifyEmail.resentSuccess'));
      setCooldown(RESEND_COOLDOWN);
      turnstileRef.current?.reset();
    } catch (err: any) {
      turnstileRef.current?.reset();
      setError(err?.response?.data?.message || t('verifyEmail.resendFailed'));
    }
  };

  return (
    <AuthLayout
      overline={t('verifyEmail.overline')}
      title={t('verifyEmail.title')}
      subtitle={t('verifyEmail.subtitle')}
      footer={
        <p className={styles.footerLine}>
          {t('verifyEmail.alreadyVerified')}{' '}
          <Link to="/signin" className={styles.inlineLink}>
            {t('auth.signin')}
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
          label={t('verifyEmail.otpLabel')}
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
          {isLoading ? t('verifyEmail.verifying') : t('verifyEmail.verifyButton')}
        </Button>

        <TurnstileWidget
          ref={turnstileRef}
          action="resend_verification"
          onTokenChange={(tok) => {
            setCaptchaToken(tok);
            if (tok) setCaptchaError(null);
          }}
          onAvailabilityChange={setCaptchaEnabled}
          error={captchaError}
        />

        <Button
          type="button"
          variant="outline"
          fullWidth
          disabled={cooldown > 0}
          onClick={handleResend}
        >
          {cooldown > 0
            ? t('verifyEmail.resendIn', { seconds: cooldown })
            : t('verifyEmail.resendButton')}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default VerifyEmailPage;
