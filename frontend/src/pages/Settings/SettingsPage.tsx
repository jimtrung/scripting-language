import { useState, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '../../store/store';
import { setTheme } from '../../store/uiSlice';
import { setAutoplay } from '../../store/playerSlice';
import { Icon } from '../../components/Icons/Icons';
import Button from '../../components/Shared/Button';
import OAuthProviderIcon from '../../components/Icons/OAuthProviderIcon';
import Alert from '../../components/common/Alert';
import { authApi } from '../../api/auth.api';
import TwoFactorSecurityCard from './TwoFactorSecurityCard';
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

  // Linked OAuth state
  const [oauthMsg, setOauthMsg] = useState<string | null>(null);
  const [oauthErr, setOauthErr] = useState<string | null>(null);
  const [oauthAccounts, setOauthAccounts] = useState<Array<{ id: string; provider: string; email: string | null }>>([]);
  const [oauthProviders, setOauthProviders] = useState<Array<{ provider: string; enabled: boolean }>>([]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', currentTheme);
  }, [currentTheme]);

  useEffect(() => {
    authApi
      .listOAuthAccounts()
      .then((res) => setOauthAccounts(res?.accounts || []))
      .catch(() => {});
    authApi
      .getOAuthProviders()
      .then((res) => setOauthProviders((res?.providers || []).filter((p) => p.enabled)))
      .catch(() => {});
  }, []);

  const handleLinkOAuth = async (provider: 'google' | 'github') => {
    setOauthErr(null);
    setOauthMsg(null);
    try {
      const res = await authApi.startOAuthLink(provider);
      if (res?.authorizationUrl) {
        window.location.href = res.authorizationUrl;
      }
    } catch (err: any) {
      setOauthErr(err?.response?.data?.message || `Unable to link ${provider}`);
    }
  };

  const handleUnlinkOAuth = async (provider: string) => {
    setOauthErr(null);
    setOauthMsg(null);
    try {
      await authApi.unlinkOAuth(provider);
      setOauthAccounts((prev) => prev.filter((a) => a.provider !== provider));
      setOauthMsg(t('security.unlinkedSuccess', { provider }));
    } catch (err: any) {
      setOauthErr(err?.response?.data?.message || `Unable to unlink ${provider}`);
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
          <TwoFactorSecurityCard />

          {oauthErr && (
            <div style={{ padding: '0 var(--space-5) var(--space-3)' }}>
              <Alert variant="error">{oauthErr}</Alert>
            </div>
          )}
          {oauthMsg && !oauthErr && (
            <div style={{ padding: '0 var(--space-5) var(--space-3)' }}>
              <Alert variant="success">{oauthMsg}</Alert>
            </div>
          )}

          <div className={styles.settingRow} style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <div className={styles.settingInfo}>
              <span className={styles.settingLabel}>{t('security.linkedOAuthTitle')}</span>
              <span className={styles.settingDesc}>
                {t('security.linkedOAuthDesc')}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {oauthAccounts.map((acc) => {
                const label = acc.provider === 'google' ? 'Google' : acc.provider === 'github' ? 'GitHub' : acc.provider;
                return (
                  <Button
                    key={acc.id || acc.provider}
                    variant="secondary"
                    onClick={() => handleUnlinkOAuth(acc.provider)}
                  >
                    <OAuthProviderIcon provider={acc.provider} size={18} />
                    <span>{t('security.unlinkProvider', { provider: label, email: acc.email || t('security.linked') })}</span>
                  </Button>
                );
              })}
              {oauthProviders
                .filter((p) => !oauthAccounts.some((a) => a.provider === p.provider))
                .map((p) => (
                  <Button
                    key={p.provider}
                    variant="secondary"
                    onClick={() => handleLinkOAuth(p.provider as 'google' | 'github')}
                  >
                    <OAuthProviderIcon provider={p.provider} size={18} />
                    <span>{t('security.linkProvider', { provider: p.provider === 'google' ? 'Google' : 'GitHub' })}</span>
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
