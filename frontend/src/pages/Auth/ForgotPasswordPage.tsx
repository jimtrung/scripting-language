import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import AuthLayout from '../../components/common/AuthLayout';
import FormField from '../../components/common/FormField/FormField';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import { Icon } from '../../components/Icons/Icons';
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from '../../components/common/TurnstileWidget';
import styles from './ForgotPasswordPage.module.css';

const RESEND_COOLDOWN_SECONDS = 30;

const ForgotPasswordPage = () => {
  const { t } = useTranslation();
  const { forgotPassword } = useAuth();

  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [cooldown, setCooldown] = useState(0);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const sentHeadingRef = useRef<HTMLHeadingElement>(null);

  // Focus the error summary once it has rendered (after an API failure)
  useEffect(() => {
    if (error) errorSummaryRef.current?.focus();
  }, [error]);

  // Resend cooldown — counts down from RESEND_COOLDOWN_SECONDS after each send
  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldown((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  // Move focus to the success panel when the email goes out
  useEffect(() => {
    if (sent) {
      sentHeadingRef.current?.focus();
    }
  }, [sent]);

  const submitEmail = async () => {
    setError(null);
    setFieldError(undefined);

    const trimmed = email.trim();
    if (!trimmed) {
      setFieldError('Vui lòng nhập email');
      document.getElementById('forgot-email')?.focus();
      return;
    }
    if (!/\S+@\S+\.\S+/.test(trimmed)) {
      setFieldError('Email không hợp lệ');
      document.getElementById('forgot-email')?.focus();
      return;
    }

    if (captchaEnabled && !captchaToken) {
      setCaptchaError('Vui lòng hoàn thành xác minh bảo mật trước khi gửi.');
      return;
    }
    setCaptchaError(null);

    setIsLoading(true);
    try {
      await forgotPassword(trimmed, captchaToken || undefined);
      setSent(true);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      turnstileRef.current?.reset();
    } catch (err: any) {
      turnstileRef.current?.reset();
      const message = err?.response?.data?.message;
      setError(message || 'Đã xảy ra lỗi. Vui lòng thử lại.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitEmail();
  };

  const handleResend = () => {
    if (cooldown > 0 || isLoading) return;
    void submitEmail();
  };

  if (sent) {
    return (
      <AuthLayout overline={t('auth.sentOverline')}>
        <div className={styles.sentPanel}>
          <div className={styles.sentIcon} aria-hidden="true">
            <Icon name="Mail" size={28} />
          </div>
          <h2 ref={sentHeadingRef} tabIndex={-1} className={styles.sentTitle}>
            {t('auth.sentTitle')}
          </h2>
          <p className={styles.sentDesc}>{t('auth.sentSubtitle', { email })}</p>
          <p className={styles.sentHint}>{t('auth.sentHint')}</p>

          <div className={styles.sentActions}>
            <Link to="/signin" className={styles.backToSignin}>
              <Icon name="ChevronLeft" size={18} />
              <span>{t('auth.backToSignin')}</span>
            </Link>

            <button
              type="button"
              className={styles.resend}
              onClick={handleResend}
              disabled={cooldown > 0 || isLoading}
              aria-disabled={cooldown > 0}
            >
              {cooldown > 0
                ? t('auth.resendIn', { seconds: cooldown })
                : isLoading
                  ? t('auth.sending')
                  : t('auth.resendLink')}
            </button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      overline={t('auth.forgotOverline')}
      title={t('auth.forgotTitle')}
      subtitle={t('auth.forgotSubtitle')}
      footer={
        <p className={styles.footerLine}>
          {t('auth.rememberPassword')}{' '}
          <Link to="/signin" className={styles.inlineLink}>
            {t('auth.backToSignin')}
          </Link>
        </p>
      }
    >
      {(error ?? fieldError) && (
        <div ref={errorSummaryRef} tabIndex={-1} className={styles.errorSummary}>
          <Alert variant="error">{error ?? fieldError}</Alert>
        </div>
      )}

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <FormField
          id="forgot-email"
          name="email"
          type="email"
          label={t('auth.email')}
          icon="Mail"
          placeholder={t('auth.emailPlaceholder')}
          autoComplete="email"
          autoFocus
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (fieldError) setFieldError(undefined);
          }}
          error={fieldError}
          required
        />

        <TurnstileWidget
          ref={turnstileRef}
          action="forgot_password"
          onTokenChange={(tok) => {
            setCaptchaToken(tok);
            if (tok) setCaptchaError(null);
          }}
          onAvailabilityChange={setCaptchaEnabled}
          error={captchaError}
        />

        <Button type="submit" variant="primary" size="lg" fullWidth disabled={isLoading}>
          {isLoading && <span className={styles.spinner} aria-hidden="true" />}
          {isLoading ? t('auth.sending') : t('auth.sendResetLink')}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default ForgotPasswordPage;
