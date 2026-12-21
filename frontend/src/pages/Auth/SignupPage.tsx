import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { Icon } from '../../components/Icons/Icons';
import AuthLayout from '../../components/common/AuthLayout';
import FormField from '../../components/common/FormField/FormField';
import PasswordField from '../../components/common/FormField/PasswordField';
import PasswordStrength from '../../components/common/FormField/PasswordStrength';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import OAuthProviderIcon from '../../components/Icons/OAuthProviderIcon';
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from '../../components/common/TurnstileWidget';
import { authApi } from '../../api/auth.api';
import styles from './SignupPage.module.css';

type FormErrors = Partial<Record<'username' | 'email' | 'password' | 'displayName', string>>;

const SignupPage = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { signup } = useAuth();

  const [formData, setFormData] = useState({
    username: '',
    email: '',
    password: '',
    displayName: '',
    marketing: false,
    shareData: false,
  });

  const [step, setStep] = useState<1 | 2>(1);
  const [errors, setErrors] = useState<FormErrors>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [oauthProviders, setOauthProviders] = useState<Array<{ provider: string; enabled: boolean }>>([]);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    authApi
      .getOAuthProviders()
      .then((res) => {
        setOauthProviders((res?.providers || []).filter((p) => p.enabled));
      })
      .catch(() => {});
  }, []);

  const handleOAuthStart = async (provider: 'google' | 'github') => {
    setGeneralError(null);
    try {
      const res = await authApi.startOAuth(provider);
      if (res?.authorizationUrl) {
        window.location.href = res.authorizationUrl;
      }
    } catch (err: any) {
      setGeneralError(err?.response?.data?.message || `Unable to start ${provider} sign-up`);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type } = e.target;
    const checked = (e.target as HTMLInputElement).checked;
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }));
    if (errors[name as keyof FormErrors]) {
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    }
  };

  // Focus the error summary once it has rendered (after an API failure)
  useEffect(() => {
    if (generalError) errorSummaryRef.current?.focus();
  }, [generalError]);

  const computeStep1Errors = (): FormErrors => {
    const next: FormErrors = {};
    if (!formData.username.trim()) {
      next.username = 'Vui lòng nhập tên người dùng';
    }
    if (!formData.email.trim()) {
      next.email = 'Vui lòng nhập email';
    } else if (!/\S+@\S+\.\S+/.test(formData.email)) {
      next.email = 'Email không hợp lệ';
    }
    if (!formData.password) {
      next.password = 'Vui lòng nhập mật khẩu';
    } else if (formData.password.length < 8) {
      next.password = 'Mật khẩu phải có ít nhất 8 ký tự';
    }
    return next;
  };

  const computeStep2Errors = (): FormErrors => {
    const next: FormErrors = {};
    if (!formData.displayName.trim()) {
      next.displayName = 'Vui lòng nhập tên hiển thị của bạn';
    }
    return next;
  };

  const firstInvalidId = (errs: FormErrors): string => {
    if (errs.username) return 'signup-username';
    if (errs.email) return 'signup-email';
    if (errs.password) return 'signup-password';
    return 'signup-displayname';
  };

  const handleNextStep = () => {
    setGeneralError(null);
    const next = computeStep1Errors();
    setErrors(next);
    if (Object.keys(next).length === 0) {
      setStep(2);
      return;
    }
    document.getElementById(firstInvalidId(next))?.focus();
  };

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setGeneralError(null);

    if (step === 1) {
      handleNextStep();
      return;
    }

    const next = computeStep2Errors();
    setErrors(next);
    if (Object.keys(next).length > 0) {
      document.getElementById('signup-displayname')?.focus();
      return;
    }

    if (captchaEnabled && !captchaToken) {
      setCaptchaError('Vui lòng hoàn thành xác minh bảo mật trước khi đăng ký.');
      return;
    }
    setCaptchaError(null);

    setIsLoading(true);
    try {
      const res: any = await signup(
        formData.username.trim(),
        formData.email.trim(),
        formData.password,
        captchaToken || undefined,
      );
      if (res?.requiresVerification || res?.requires_verification) {
        navigate(`/verify-email?email=${encodeURIComponent(formData.email.trim())}`, {
          state: { email: formData.email.trim() },
        });
      } else {
        navigate('/signin');
      }
    } catch (err: any) {
      turnstileRef.current?.reset();
      const status = err?.response?.status;
      const message: string = err?.response?.data?.message || '';

      if (status === 400 && (message.toLowerCase().includes('password') || message.toLowerCase().includes('weak'))) {
        setGeneralError('Mật khẩu đăng ký quá yếu. Vui lòng sử dụng mật khẩu mạnh hơn.');
      } else if (status === 409) {
        setGeneralError('Tên người dùng hoặc email đã tồn tại.');
      } else if (status >= 500) {
        setGeneralError('Lỗi hệ thống. Vui lòng thử lại sau.');
      } else {
        setGeneralError(message || 'Đăng ký thất bại. Vui lòng thử lại.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      overline={t('auth.signupOverline')}
      title={t('auth.signupTitle')}
      subtitle={t('auth.signupSubtitle')}
      footer={
        <p className={styles.footerLine}>
          {t('auth.hasAccount')}{' '}
          <Link to="/signin" className={styles.inlineLink}>
            {t('auth.signin')}
          </Link>
        </p>
      }
    >
      {/* Step indicator */}
      <ol className={styles.steps} aria-label={t('auth.signupOverline')}>
        <li
          className={`${styles.step} ${step >= 1 ? styles.stepActive : ''}`}
          aria-current={step === 1 ? 'step' : undefined}
        >
          <span className={styles.stepIndex}>01</span>
          <span className={styles.stepLabel}>{t('auth.step1')}</span>
        </li>
        <li className={styles.stepConnector} aria-hidden="true" />
        <li
          className={`${styles.step} ${step >= 2 ? styles.stepActive : ''}`}
          aria-current={step === 2 ? 'step' : undefined}
        >
          <span className={styles.stepIndex}>02</span>
          <span className={styles.stepLabel}>{t('auth.step2')}</span>
        </li>
      </ol>

      {(generalError ?? Object.values(errors).filter(Boolean).join(' ')) && (
        <div ref={errorSummaryRef} tabIndex={-1} className={styles.errorSummary}>
          <Alert variant="error">
            {generalError ?? Object.values(errors).filter(Boolean).join(' ')}
          </Alert>
        </div>
      )}

      <form onSubmit={handleSubmit} className={styles.form} noValidate>
        {step === 1 && (
          <>
            <FormField
              id="signup-username"
              name="username"
              type="text"
              label={t('auth.username')}
              icon="User"
              placeholder={t('auth.usernamePlaceholder')}
              autoComplete="username"
              autoFocus
              value={formData.username}
              onChange={handleChange}
              error={errors.username}
              required
            />

            <FormField
              id="signup-email"
              name="email"
              type="email"
              label={t('auth.email')}
              icon="Mail"
              placeholder={t('auth.emailPlaceholder')}
              autoComplete="email"
              value={formData.email}
              onChange={handleChange}
              error={errors.email}
              required
            />

            <div className={styles.passwordField}>
              <PasswordField
                id="signup-password"
                name="password"
                label={t('auth.passwordCreate')}
                placeholder={t('auth.password')}
                autoComplete="new-password"
                value={formData.password}
                onChange={handleChange}
                error={errors.password}
                required
              />
              <PasswordStrength password={formData.password} />
            </div>

            <Button type="button" variant="primary" size="lg" fullWidth onClick={handleNextStep}>
              {t('auth.next')}
              <Icon name="ChevronRight" size={18} />
            </Button>

            {oauthProviders.length > 0 && (
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div
                  style={{
                    textAlign: 'center',
                    fontSize: 12,
                    color: 'var(--text-tertiary)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                  }}
                >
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

        {step === 2 && (
          <>
            <FormField
              id="signup-displayname"
              name="displayName"
              type="text"
              label={t('auth.nameQ')}
              icon="User"
              placeholder={t('auth.fullName')}
              autoComplete="name"
              autoFocus
              value={formData.displayName}
              onChange={handleChange}
              error={errors.displayName}
              hint={t('auth.displayNameHint')}
              required
            />

            <fieldset className={styles.consentGroup}>
              <label className={styles.consentLabel}>
                <input
                  type="checkbox"
                  name="marketing"
                  checked={formData.marketing}
                  onChange={handleChange}
                  className={styles.consentCheckbox}
                />
                <span>{t('auth.marketing')}</span>
              </label>
              <label className={styles.consentLabel}>
                <input
                  type="checkbox"
                  name="shareData"
                  checked={formData.shareData}
                  onChange={handleChange}
                  className={styles.consentCheckbox}
                />
                <span>{t('auth.shareData')}</span>
              </label>
            </fieldset>

            <TurnstileWidget
              ref={turnstileRef}
              action="signup"
              onTokenChange={(tok) => {
                setCaptchaToken(tok);
                if (tok) setCaptchaError(null);
              }}
              onAvailabilityChange={setCaptchaEnabled}
              error={captchaError}
            />

            <p className={styles.terms}>{t('auth.terms')}</p>

            <div className={styles.formActions}>
              <Button type="button" variant="ghost" onClick={() => setStep(1)} disabled={isLoading}>
                {t('auth.back')}
              </Button>
              <Button type="submit" variant="primary" size="lg" disabled={isLoading}>
                {isLoading && <span className={styles.spinner} aria-hidden="true" />}
                {isLoading ? t('auth.creatingAccount') : t('auth.signup')}
              </Button>
            </div>
          </>
        )}
      </form>
    </AuthLayout>
  );
};

export default SignupPage;
