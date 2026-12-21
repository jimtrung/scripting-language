import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import AuthLayout from '../../components/common/AuthLayout';
import PasswordField from '../../components/common/FormField/PasswordField';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import { Icon } from '../../components/Icons/Icons';
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from '../../components/common/TurnstileWidget';
import styles from './ForgotPasswordPage.module.css';

const ResetPasswordPage = () => {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const { resetPassword } = useAuth();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    password?: string;
    confirmPassword?: string;
  }>({});
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (error || !token) errorSummaryRef.current?.focus();
  }, [error, token]);

  useEffect(() => {
    if (success) successHeadingRef.current?.focus();
  }, [success]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});

    if (!token) {
      setError(t('auth.missingResetToken'));
      return;
    }

    const errors: { password?: string; confirmPassword?: string } = {};

    if (!password) {
      errors.password = t('auth.passwordRequired');
    } else if (password.length < 6) {
      errors.password = t('auth.passwordHint');
    }

    if (!confirmPassword) {
      errors.confirmPassword = t('auth.passwordRequired');
    } else if (password !== confirmPassword) {
      errors.confirmPassword = t('auth.passwordMismatch');
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    if (captchaEnabled && !captchaToken) {
      setCaptchaError('Please complete the human verification challenge.');
      return;
    }
    setCaptchaError(null);

    setIsLoading(true);
    try {
      await resetPassword(token, password, captchaToken || undefined);
      setSuccess(true);
    } catch (err: any) {
      turnstileRef.current?.reset();
      const message =
        err?.response?.data?.message ||
        err?.message ||
        t('auth.errorOccurred');
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  if (success) {
    return (
      <AuthLayout overline={t('auth.resetPasswordOverline')}>
        <div className={styles.sentPanel}>
          <div className={styles.sentIcon} aria-hidden="true">
            <Icon name="Check" size={28} />
          </div>
          <h2 ref={successHeadingRef} tabIndex={-1} className={styles.sentTitle}>
            {t('auth.resetPasswordSuccess')}
          </h2>
          <p className={styles.sentDesc}>{t('auth.signinDesc')}</p>

          <div className={styles.sentActions}>
            <Link to="/signin" className={styles.backToSignin}>
              <Icon name="ChevronLeft" size={18} />
              <span>{t('auth.signin')}</span>
            </Link>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      overline={t('auth.resetPasswordOverline')}
      title={t('auth.resetPasswordTitle')}
      subtitle={t('auth.resetPasswordSubtitle')}
      footer={
        <p className={styles.footerLine}>
          {t('auth.rememberPassword')}{' '}
          <Link to="/signin" className={styles.inlineLink}>
            {t('auth.backToSignin')}
          </Link>
        </p>
      }
    >
      {(!token || error) && (
        <div ref={errorSummaryRef} tabIndex={-1} className={styles.errorSummary}>
          <Alert variant="error">
            {!token ? t('auth.missingResetToken') : error}
          </Alert>
        </div>
      )}

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <PasswordField
          id="reset-password"
          name="password"
          label={t('auth.newPassword')}
          placeholder={t('auth.newPasswordPlaceholder')}
          autoComplete="new-password"
          autoFocus
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldErrors.password) {
              setFieldErrors((prev) => ({ ...prev, password: undefined }));
            }
          }}
          error={fieldErrors.password}
          required
        />

        <PasswordField
          id="reset-confirm-password"
          name="confirmPassword"
          label={t('auth.confirmPassword')}
          placeholder={t('auth.newPasswordPlaceholder')}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (fieldErrors.confirmPassword) {
              setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
            }
          }}
          error={fieldErrors.confirmPassword}
          required
        />

        <TurnstileWidget
          ref={turnstileRef}
          action="reset_password"
          onTokenChange={(tok) => {
            setCaptchaToken(tok);
            if (tok) setCaptchaError(null);
          }}
          onAvailabilityChange={setCaptchaEnabled}
          error={captchaError}
        />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          disabled={isLoading || !token}
        >
          {isLoading && <span className={styles.spinner} aria-hidden="true" />}
          {isLoading ? t('auth.resettingPassword') : t('auth.resetPasswordButton')}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default ResetPasswordPage;

