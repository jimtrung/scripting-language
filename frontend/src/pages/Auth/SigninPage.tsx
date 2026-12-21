import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { authApi } from '../../api/auth.api';
import AuthLayout from '../../components/common/AuthLayout';
import FormField from '../../components/common/FormField/FormField';
import PasswordField from '../../components/common/FormField/PasswordField';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import OAuthProviderIcon from '../../components/Icons/OAuthProviderIcon';
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from '../../components/common/TurnstileWidget';
import { isCaptchaRequiredError } from '../../services/turnstile.service';
import styles from './SigninPage.module.css';

const REMEMBERED_USERNAME_KEY = 'resonance.rememberedUsername';

const SigninPage = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { signin, verifyTwoFactorLogin } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaProvider, setMfaProvider] = useState<string | null>(null);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [oauthProviders, setOauthProviders] = useState<Array<{ provider: string; enabled: boolean }>>([]);
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  // Restore a remembered username (never the password) on mount & handle OAuth MFA redirect
  useEffect(() => {
    const remembered = localStorage.getItem(REMEMBERED_USERNAME_KEY);
    if (remembered) {
      setUsername(remembered);
      setRememberMe(true);
    }
    const oauthErr = searchParams.get('oauth_error');
    if (oauthErr) {
      setError(oauthErr);
    }
    const mfaParam = searchParams.get('mfa_required');
    if (mfaParam === '1' || mfaParam === 'true') {
      setMfaRequired(true);
      setMfaProvider(searchParams.get('provider') || 'OAuth');
      setUseRecoveryCode(false);
      setOtpInput('');
      setError(null);
    }
    authApi
      .getOAuthProviders()
      .then((res) => {
        setOauthProviders((res?.providers || []).filter((p) => p.enabled));
      })
      .catch(() => {});
  }, [searchParams]);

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

    if (captchaRequired && !captchaToken) {
      setCaptchaError('Please complete the human verification challenge before signing in.');
      return;
    }
    setCaptchaError(null);

    setIsLoading(true);
    try {
      const profileData: any = await signin(
        username.trim(),
        password,
        captchaRequired ? captchaToken || undefined : undefined,
      );

      if (profileData?.requiresTwoFactor && profileData?.mfaToken) {
        setMfaToken(profileData.mfaToken);
        setMfaRequired(true);
        setMfaProvider(null);
        setOtpInput('');
        setUseRecoveryCode(false);
        return;
      }

      if (rememberMe) {
        localStorage.setItem(REMEMBERED_USERNAME_KEY, username.trim());
      } else {
        localStorage.removeItem(REMEMBERED_USERNAME_KEY);
      }

      setCaptchaRequired(false);
      setCaptchaToken(null);
      navigate(profileData?.role === 'admin' ? '/admin' : '/');
    } catch (err: any) {
      const status = err?.response?.status ?? err?.status;
      const data = err?.response?.data;
      const message = data?.message;

      if (isCaptchaRequiredError(err)) {
        setCaptchaRequired(true);
        turnstileRef.current?.reset();
      } else if (captchaRequired) {
        turnstileRef.current?.reset();
      }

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

  const handleVerifyTwoFactor = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleaned = otpInput.trim();
    if ((!mfaToken && !mfaRequired) || !cleaned) {
      setError(useRecoveryCode ? 'Please enter a recovery code.' : 'Please enter your 6-digit authenticator code.');
      return;
    }
    if (!useRecoveryCode && !/^\d{6}$/.test(cleaned.replace(/\s+/g, ''))) {
      setError('Please enter a valid 6-digit authenticator code.');
      return;
    }
    setError(null);
    setIsLoading(true);
    try {
      const profileData: any = await verifyTwoFactorLogin(
        mfaToken || undefined,
        useRecoveryCode
          ? { recoveryCode: cleaned }
          : { code: cleaned.replace(/\s+/g, '') },
      );
      if (!mfaProvider) {
        if (rememberMe && username.trim()) {
          localStorage.setItem(REMEMBERED_USERNAME_KEY, username.trim());
        } else {
          localStorage.removeItem(REMEMBERED_USERNAME_KEY);
        }
      }
      setMfaToken(null);
      setMfaRequired(false);
      setMfaProvider(null);
      navigate(profileData?.role === 'admin' ? '/admin' : '/');
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Invalid verification code');
    } finally {
      setIsLoading(false);
    }
  };

  const handleOAuthStart = async (provider: 'google' | 'github') => {
    setError(null);
    try {
      const res = await authApi.startOAuth(provider);
      if (res?.authorizationUrl) {
        window.location.href = res.authorizationUrl;
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || `Unable to start ${provider} sign-in`);
    }
  };

  const isMfaStep = Boolean(mfaToken || mfaRequired);

  return (
    <AuthLayout
      overline={isMfaStep ? t('security.twoFactorOverline') : t('auth.signinOverline')}
      title={isMfaStep ? t('security.verifyIdentityTitle') : t('auth.signinTitle')}
      subtitle={
        isMfaStep
          ? useRecoveryCode
            ? t('security.enterRecoverySubtitle')
            : mfaProvider
              ? t('security.oauthMfaSubtitle', {
                  provider: mfaProvider.charAt(0).toUpperCase() + mfaProvider.slice(1),
                })
              : t('security.enterOtpSubtitle')
          : t('auth.signinSubtitle')
      }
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

      {isMfaStep ? (
        <form className={styles.form} onSubmit={handleVerifyTwoFactor} noValidate>
          <FormField
            id="signin-2fa-code"
            name="code"
            type="text"
            inputMode={useRecoveryCode ? 'text' : 'numeric'}
            maxLength={useRecoveryCode ? 20 : 6}
            label={useRecoveryCode ? t('security.recoveryCodeLabel') : t('security.authenticatorCodeLabel')}
            icon="Lock"
            placeholder={useRecoveryCode ? 'XXXXX-XXXXX' : '000000'}
            autoComplete="one-time-code"
            autoFocus
            value={otpInput}
            onChange={(e) => {
              const val = useRecoveryCode
                ? e.target.value
                : e.target.value.replace(/\D/g, '').slice(0, 6);
              setOtpInput(val);
            }}
            required
          />

          <div className={styles.formRow}>
            <button
              type="button"
              className={styles.forgotLink}
              onClick={() => {
                setUseRecoveryCode((v) => !v);
                setOtpInput('');
                setError(null);
              }}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
            >
              {useRecoveryCode ? t('security.useAuthenticatorInstead') : t('security.useRecoveryInstead')}
            </button>
            <button
              type="button"
              className={styles.forgotLink}
              onClick={() => {
                setMfaToken(null);
                setMfaRequired(false);
                setMfaProvider(null);
                setOtpInput('');
                setError(null);
                if (searchParams.get('mfa_required')) {
                  navigate('/signin', { replace: true });
                }
              }}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
            >
              {t('security.backToPassword')}
            </button>
          </div>

          <Button type="submit" variant="primary" size="lg" fullWidth disabled={isLoading}>
            {isLoading && <span className={styles.spinner} aria-hidden="true" />}
            {isLoading ? t('security.verifying') : t('security.verifyAndSignIn')}
          </Button>
        </form>
      ) : (
        <>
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

            {captchaRequired && (
              <TurnstileWidget
                ref={turnstileRef}
                action="login"
                onTokenChange={(tok) => {
                  setCaptchaToken(tok);
                  if (tok) setCaptchaError(null);
                }}
                error={captchaError}
              />
            )}

            <Button type="submit" variant="primary" size="lg" fullWidth disabled={isLoading}>
              {isLoading && <span className={styles.spinner} aria-hidden="true" />}
              {isLoading ? t('auth.signingIn') : t('auth.signin')}
            </Button>
          </form>

          {oauthProviders.length > 0 && (
            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                {t('auth.orContinueWith')}
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                {oauthProviders.map((p) => (
                  <Button
                    key={p.provider}
                    type="button"
                    variant="secondary"
                    size="md"
                    fullWidth
                    onClick={() => handleOAuthStart(p.provider as 'google' | 'github')}
                  >
                    <OAuthProviderIcon provider={p.provider} size={18} />
                    <span>{p.provider === 'google' ? 'Google' : 'GitHub'}</span>
                  </Button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </AuthLayout>
  );
};

export default SigninPage;
