import { useState, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '../../store/store';
import { setTheme } from '../../store/uiSlice';
import { setAutoplay } from '../../store/playerSlice';
import { Icon } from '../../components/Icons/Icons';
import Button from '../../components/Shared/Button';
import { authApi } from '../../api/auth.api';
import styles from './SettingsPage.module.css';
import { useTranslation } from 'react-i18next';

interface Settings {
  autoplay: boolean;
  explicitContent: boolean;
}

const SettingsPage = () => {
  const { t, i18n } = useTranslation();
  const dispatch = useDispatch();
  const currentTheme = useSelector((state: RootState) => state.ui.theme);
  const autoplayEnabled = useSelector((state: RootState) => state.player.autoplay);

  const [settings, setSettings] = useState<Settings>({
    autoplay: autoplayEnabled,
    explicitContent: false,
  });

  useEffect(() => {
    setSettings((prev) => ({ ...prev, autoplay: autoplayEnabled }));
  }, [autoplayEnabled]);

  const [saveStatus, setSaveStatus] = useState('');

  // Security: TOTP 2FA & Linked OAuth state
  const [tfaEnabled, setTfaEnabled] = useState(false);
  const [remainingCodes, setRemainingCodes] = useState(0);
  const [tfaSetup, setTfaSetup] = useState<{ secret: string; otpauthUri: string; qrCodeUrl: string } | null>(null);
  const [tfaCode, setTfaCode] = useState('');
  const [tfaPassword, setTfaPassword] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [securityMsg, setSecurityMsg] = useState<string | null>(null);
  const [securityErr, setSecurityErr] = useState<string | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [oauthAccounts, setOauthAccounts] = useState<Array<{ id: string; provider: string; email: string | null }>>([]);
  const [oauthProviders, setOauthProviders] = useState<Array<{ provider: string; enabled: boolean }>>([]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', currentTheme);
  }, [currentTheme]);

  useEffect(() => {
    authApi
      .getTwoFactorStatus()
      .then((res) => {
        setTfaEnabled(Boolean(res?.enabled));
        setRemainingCodes(Number(res?.remainingRecoveryCodes || 0));
      })
      .catch(() => {});
    authApi
      .listOAuthAccounts()
      .then((res) => setOauthAccounts(res?.accounts || []))
      .catch(() => {});
    authApi
      .getOAuthProviders()
      .then((res) => setOauthProviders((res?.providers || []).filter((p) => p.enabled)))
      .catch(() => {});
  }, []);

  const handleBegin2fa = async () => {
    setSecurityErr(null);
    setSecurityMsg(null);
    setSecurityBusy(true);
    try {
      const setup = await authApi.beginTwoFactorSetup();
      setTfaSetup(setup);
      setTfaCode('');
    } catch (err: any) {
      setSecurityErr(err?.response?.data?.message || 'Failed to start 2FA setup');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleVerify2faSetup = async () => {
    if (!tfaCode.trim()) return;
    setSecurityErr(null);
    setSecurityBusy(true);
    try {
      const res = await authApi.verifyTwoFactorSetup(tfaCode.trim());
      setTfaEnabled(true);
      setTfaSetup(null);
      setTfaCode('');
      setRecoveryCodes(res.recoveryCodes || []);
      setRemainingCodes((res.recoveryCodes || []).length);
      setSecurityMsg(t('security.enabledSuccess'));
    } catch (err: any) {
      setSecurityErr(err?.response?.data?.message || 'Invalid verification code');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleRegenerateCodes = async () => {
    if (!tfaPassword || !tfaCode.trim()) {
      setSecurityErr('Enter your current password and a 6-digit authenticator code to regenerate recovery codes.');
      return;
    }
    setSecurityErr(null);
    setSecurityBusy(true);
    try {
      const res = await authApi.regenerateRecoveryCodes({
        password: tfaPassword,
        code: tfaCode.trim(),
      });
      setRecoveryCodes(res.recoveryCodes || []);
      setRemainingCodes((res.recoveryCodes || []).length);
      setTfaCode('');
      setTfaPassword('');
      setSecurityMsg(t('security.regeneratedSuccess'));
    } catch (err: any) {
      setSecurityErr(err?.response?.data?.message || 'Could not regenerate recovery codes');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleDisable2fa = async () => {
    if (!tfaPassword || !tfaCode.trim()) {
      setSecurityErr('Enter your password and a valid authenticator/recovery code to disable 2FA.');
      return;
    }
    setSecurityErr(null);
    setSecurityBusy(true);
    try {
      await authApi.disableTwoFactor({
        password: tfaPassword,
        code: tfaCode.trim(),
      });
      setTfaEnabled(false);
      setRemainingCodes(0);
      setRecoveryCodes(null);
      setTfaCode('');
      setTfaPassword('');
      setSecurityMsg(t('security.disabledSuccess'));
    } catch (err: any) {
      setSecurityErr(err?.response?.data?.message || 'Could not disable 2FA');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleLinkOAuth = async (provider: 'google' | 'github') => {
    setSecurityErr(null);
    try {
      const res = await authApi.startOAuthLink(provider);
      if (res?.authorizationUrl) {
        window.location.href = res.authorizationUrl;
      }
    } catch (err: any) {
      setSecurityErr(err?.response?.data?.message || `Unable to link ${provider}`);
    }
  };

  const handleUnlinkOAuth = async (provider: string) => {
    setSecurityErr(null);
    try {
      await authApi.unlinkOAuth(provider);
      setOauthAccounts((prev) => prev.filter((a) => a.provider !== provider));
      setSecurityMsg(t('security.unlinkedSuccess', { provider }));
    } catch (err: any) {
      setSecurityErr(err?.response?.data?.message || `Unable to unlink ${provider}`);
    }
  };

  const handleToggle = (key: keyof Settings) => {
    setSettings((prev) => {
      const nextValue = !prev[key];
      if (key === 'autoplay') {
        dispatch(setAutoplay(nextValue));
      }
      return { ...prev, [key]: nextValue };
    });
  };

  const handleThemeChange = (theme: 'dark' | 'light') => {
    dispatch(setTheme(theme));
  };

  const handleLanguageChange = (lang: string) => {
    i18n.changeLanguage(lang);
  };

  const handleSave = () => {
    setSaveStatus('saving');
    setTimeout(() => {
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus(''), 2000);
    }, 300);
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t('common.settings')}</h1>
        <Button onClick={handleSave} disabled={saveStatus === 'saving'}>
          {saveStatus === 'saving'
            ? t('settings.saving')
            : saveStatus === 'saved'
              ? t('settings.saved')
              : t('settings.save')}
        </Button>
      </header>

      {/* Appearance Section */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('settings.appearance')}</h2>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingInfo}>
              <span className={styles.settingLabel}>{t('settings.theme')}</span>
              <span className={styles.settingDesc}>{t('settings.themeDesc')}</span>
            </div>
            <div className={styles.themeOptions}>
              <button
                className={`${styles.themeBtn} ${currentTheme === 'dark' ? styles.active : ''}`}
                onClick={() => handleThemeChange('dark')}
              >
                <Icon name="Music" size={16} />
                {t('settings.dark')}
              </button>
              <button
                className={`${styles.themeBtn} ${currentTheme === 'light' ? styles.active : ''}`}
                onClick={() => handleThemeChange('light')}
              >
                <Icon name="Music" size={16} />
                {t('settings.light')}
              </button>
            </div>
          </div>

          <div className={styles.settingRow}>
            <div className={styles.settingInfo}>
              <span className={styles.settingLabel}>Language / Ngôn ngữ</span>
              <span className={styles.settingDesc}>Choose your language / Chọn ngôn ngữ của bạn</span>
            </div>
            <div className={styles.themeOptions}>
              <button
                className={`${styles.themeBtn} ${i18n.language === 'vi' ? styles.active : ''}`}
                onClick={() => handleLanguageChange('vi')}
              >
                Tiếng Việt
              </button>
              <button
                className={`${styles.themeBtn} ${i18n.language === 'en' ? styles.active : ''}`}
                onClick={() => handleLanguageChange('en')}
              >
                English
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Playback Section */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('settings.playback')}</h2>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingInfo}>
              <span className={styles.settingLabel}>{t('settings.autoplay')}</span>
              <span className={styles.settingDesc}>{t('settings.autoplayDesc')}</span>
            </div>
            <button
              className={`${styles.toggle} ${settings.autoplay ? styles.on : ''}`}
              onClick={() => handleToggle('autoplay')}
            >
              <span className={styles.toggleThumb} />
            </button>
          </div>
          <div className={styles.settingRow}>
            <div className={styles.settingInfo}>
              <span className={styles.settingLabel}>{t('settings.explicit')}</span>
              <span className={styles.settingDesc}>{t('settings.explicitDesc')}</span>
            </div>
            <button
              className={`${styles.toggle} ${settings.explicitContent ? styles.on : ''}`}
              onClick={() => handleToggle('explicitContent')}
            >
              <span className={styles.toggleThumb} />
            </button>
          </div>
        </div>
      </section>

      {/* Security Section: 2FA & Linked OAuth Accounts */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('security.sectionTitle')}</h2>
        <div className={styles.card}>
          {securityErr && (
            <div style={{ padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,0.14)', color: '#f87171', fontSize: 13, marginBottom: 12 }}>
              {securityErr}
            </div>
          )}
          {securityMsg && (
            <div style={{ padding: '10px 14px', borderRadius: 8, background: 'rgba(200,255,61,0.12)', color: 'var(--accent)', fontSize: 13, marginBottom: 12 }}>
              {securityMsg}
            </div>
          )}

          <div className={styles.settingRow}>
            <div className={styles.settingInfo}>
              <span className={styles.settingLabel}>{t('security.twoFactorTitle')}</span>
              <span className={styles.settingDesc}>
                {tfaEnabled
                  ? t('security.twoFactorEnabledDesc', { count: remainingCodes })
                  : t('security.twoFactorDisabledDesc')}
              </span>
            </div>
            {!tfaEnabled && !tfaSetup && (
              <Button onClick={handleBegin2fa} disabled={securityBusy}>
                {t('security.enable2fa')}
              </Button>
            )}
          </div>

          {tfaSetup && !tfaEnabled && (
            <div style={{ padding: '16px 0', borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                {t('security.scanQrPrompt')}
              </p>
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                <img
                  src={tfaSetup.qrCodeUrl}
                  alt="2FA QR Code"
                  width={160}
                  height={160}
                  style={{ borderRadius: 8, background: '#fff', padding: 6 }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minWidth: 220 }}>
                  <code style={{ fontSize: 13, padding: '8px 10px', borderRadius: 6, background: 'var(--surface-2)', wordBreak: 'break-all' }}>
                    {tfaSetup.secret}
                  </code>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      placeholder={t('security.enter6Digit')}
                      value={tfaCode}
                      onChange={(e) => setTfaCode(e.target.value)}
                      style={{ flex: 1, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'var(--surface-2)', color: 'var(--text-primary)' }}
                    />
                    <Button onClick={handleVerify2faSetup} disabled={securityBusy}>
                      {t('security.verifyAndActivate')}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tfaEnabled && (
            <div style={{ padding: '14px 0', borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="password"
                  placeholder={t('security.currentPassword')}
                  value={tfaPassword}
                  onChange={(e) => setTfaPassword(e.target.value)}
                  style={{ flex: 1, minWidth: 160, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'var(--surface-2)', color: 'var(--text-primary)' }}
                />
                <input
                  type="text"
                  placeholder={t('security.otpPlaceholder')}
                  value={tfaCode}
                  onChange={(e) => setTfaCode(e.target.value)}
                  style={{ width: 160, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'var(--surface-2)', color: 'var(--text-primary)' }}
                />
                <Button variant="secondary" onClick={handleRegenerateCodes} disabled={securityBusy}>
                  {t('security.regenerateCodes')}
                </Button>
                <Button variant="secondary" onClick={handleDisable2fa} disabled={securityBusy}>
                  {t('security.disable2fa')}
                </Button>
              </div>
            </div>
          )}

          {recoveryCodes && recoveryCodes.length > 0 && (
            <div style={{ padding: 14, borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--border-subtle)', marginTop: 10 }}>
              <strong style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>
                {t('security.saveRecoveryCodes')}
              </strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 13 }}>
                {recoveryCodes.map((c) => (
                  <span key={c} style={{ padding: '4px 8px', borderRadius: 4, background: 'var(--surface-1)' }}>
                    {c}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className={styles.settingRow} style={{ marginTop: 12, paddingTop: 14, borderTop: '1px solid var(--border-subtle)' }}>
            <div className={styles.settingInfo}>
              <span className={styles.settingLabel}>{t('security.linkedOAuthTitle')}</span>
              <span className={styles.settingDesc}>
                {t('security.linkedOAuthDesc')}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {oauthAccounts.map((acc) => (
                <Button
                  key={acc.id}
                  variant="secondary"
                  onClick={() => handleUnlinkOAuth(acc.provider)}
                >
                  {t('security.unlinkProvider', { provider: acc.provider, email: acc.email || t('security.linked') })}
                </Button>
              ))}
              {oauthProviders
                .filter((p) => !oauthAccounts.some((a) => a.provider === p.provider))
                .map((p) => (
                  <Button
                    key={p.provider}
                    variant="secondary"
                    onClick={() => handleLinkOAuth(p.provider as 'google' | 'github')}
                  >
                    {t('security.linkProvider', { provider: p.provider === 'google' ? 'Google' : 'GitHub' })}
                  </Button>
                ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default SettingsPage;
