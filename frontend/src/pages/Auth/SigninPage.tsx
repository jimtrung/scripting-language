import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import AuthLayout from '../../components/common/AuthLayout';
import FormField from '../../components/common/FormField/FormField';
import PasswordField from '../../components/common/FormField/PasswordField';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import styles from './SigninPage.module.css';

const REMEMBERED_USERNAME_KEY = 'resonance.rememberedUsername';

const SigninPage = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { signin } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  // Restore a remembered username (never the password) on mount
  useEffect(() => {
    const remembered = localStorage.getItem(REMEMBERED_USERNAME_KEY);
    if (remembered) {
      setUsername(remembered);
      setRememberMe(true);
    }
  }, []);

  // Focus the error summary once it has rendered (after an API failure)
  useEffect(() => {
    if (error) errorSummaryRef.current?.focus();
  }, [error]);

  const validate = () => {
    const next: { username?: string; password?: string } = {};
    if (!username.trim()) next.username = t('auth.usernameRequired');
    if (!password) next.password = t('auth.passwordRequired');
    setFieldErrors(next);
    return next;
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const nextErrors = validate();
    if (Object.keys(nextErrors).length > 0) {
      const firstInvalid = !username.trim() ? 'signin-username' : 'signin-password';
      document.getElementById(firstInvalid)?.focus();
      return;
    }

    setIsLoading(true);
    try {
      const profileData = await signin(username.trim(), password);

      if (rememberMe) {
        localStorage.setItem(REMEMBERED_USERNAME_KEY, username.trim());
      } else {
        localStorage.removeItem(REMEMBERED_USERNAME_KEY);
      }

      navigate(profileData?.role === 'admin' ? '/admin' : '/');
    } catch (err: any) {
      const status = err?.response?.status ?? err?.status;
      const data = err?.response?.data;
      const message = data?.message;

      if (status === 403 && data?.code === 'EMAIL_NOT_VERIFIED') {
        const unverifiedEmail = data?.email || '';
        navigate(
          `/verify-email${unverifiedEmail ? `?email=${encodeURIComponent(unverifiedEmail)}` : ''}`,
          { state: { email: unverifiedEmail } },
        );
        return;
      }

      if (status === 401) {
        setError(t('auth.invalidCredentials'));
      } else if (status === 404) {
        setError(t('auth.serviceUnavailable'));
      } else {
        setError(message || t('auth.unknownError'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      overline={t('auth.signinOverline')}
      title={t('auth.signinTitle')}
      subtitle={t('auth.signinSubtitle')}
      footer={
        <p className={styles.footerLine}>
          {t('auth.noAccount')}{' '}
          <Link to="/signup" className={styles.inlineLink}>
            {t('auth.createAccount')}
          </Link>
        </p>
      }
    >
      {(error ?? Object.values(fieldErrors).filter(Boolean).join(' ')) && (
        <div ref={errorSummaryRef} tabIndex={-1} className={styles.errorSummary}>
          <Alert variant="error">{error ?? Object.values(fieldErrors).filter(Boolean).join(' ')}</Alert>
        </div>
      )}

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <FormField
          id="signin-username"
          name="username"
          type="text"
          label={t('auth.username')}
          icon="User"
          placeholder={t('auth.usernamePlaceholder')}
          autoComplete="username"
          autoFocus
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            if (fieldErrors.username) setFieldErrors((prev) => ({ ...prev, username: undefined }));
          }}
          onBlur={() => {
            if (!username.trim()) setFieldErrors((prev) => ({ ...prev, username: t('auth.usernameRequired') }));
          }}
          error={fieldErrors.username}
          required
        />

        <PasswordField
          id="signin-password"
          name="password"
          label={t('auth.password')}
          placeholder={t('auth.passwordPlaceholder')}
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
          }}
          error={fieldErrors.password}
          required
        />

        <div className={styles.formRow}>
          <label className={styles.remember}>
            <input
              type="checkbox"
              className={styles.rememberCheckbox}
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
            />
            <span>{t('auth.rememberMe')}</span>
          </label>

          <Link to="/forgot-password" className={styles.forgotLink}>
            {t('auth.forgotPassword')}
          </Link>
        </div>

        <Button type="submit" variant="primary" size="lg" fullWidth disabled={isLoading}>
          {isLoading && <span className={styles.spinner} aria-hidden="true" />}
          {isLoading ? t('auth.signingIn') : t('auth.signin')}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default SigninPage;
