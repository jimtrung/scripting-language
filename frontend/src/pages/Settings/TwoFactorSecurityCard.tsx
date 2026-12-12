import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authApi } from '../../api/auth.api';
import Alert from '../../components/common/Alert';
import Button from '../../components/Shared/Button';
import { Icon } from '../../components/Icons/Icons';
import styles from './TwoFactorSecurityCard.module.css';

type ActiveDialog = 'none' | 'regenerate' | 'disable';

interface SetupState {
  secret: string;
  otpauthUri: string;
  qrCodeDataUrl: string;
}

const TwoFactorSecurityCard = () => {
  const { t } = useTranslation();

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [hasPassword, setHasPassword] = useState(true);
  const [remainingCodes, setRemainingCodes] = useState(0);

  const [setupData, setSetupData] = useState<SetupState | null>(null);
  const [setupCode, setSetupCode] = useState('');
  const [keyCopied, setKeyCopied] = useState(false);

  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [codesCopied, setCodesCopied] = useState(false);

  const [activeDialog, setActiveDialog] = useState<ActiveDialog>('none');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authApi
      .getTwoFactorStatus()
      .then((res) => {
        if (!active) return;
        setEnabled(Boolean(res?.enabled));
        setRemainingCodes(Number(res?.remainingRecoveryCodes || 0));
        if (typeof res?.hasPassword === 'boolean') {
          setHasPassword(res.hasPassword);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const resetFormInputs = () => {
    setPassword('');
    setOtpCode('');
  };

  const handleBeginSetup = async () => {
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const res = await authApi.beginTwoFactorSetup();
      setSetupData({
        secret: res.manualEntryKey || res.secret,
        otpauthUri: res.otpauthUri,
        qrCodeDataUrl: res.qrCodeDataUrl || res.qrCodeUrl,
      });
      setSetupCode('');
      setKeyCopied(false);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to initiate 2FA setup.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelSetup = () => {
    setSetupData(null);
    setSetupCode('');
    setError(null);
  };

  const handleVerifySetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = setupCode.replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setError('Please enter a valid 6-digit verification code from your authenticator app.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await authApi.verifyTwoFactorSetup(cleaned);
      setEnabled(true);
      // Immediately scrub the TOTP secret from component state — never show again
      setSetupData(null);
      setSetupCode('');
      setRecoveryCodes(res.recoveryCodes || []);
      setRemainingCodes((res.recoveryCodes || []).length);
      setCodesCopied(false);
      setSuccess(t('security.enabledSuccess'));
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyManualKey = async () => {
    if (!setupData?.secret) return;
    try {
      await navigator.clipboard.writeText(setupData.secret);
      setKeyCopied(true);
      setTimeout(() => setKeyCopied(false), 2500);
    } catch {
      setError('Unable to copy to clipboard. Please copy the key manually.');
    }
  };

  const handleCopyAllRecoveryCodes = async () => {
    if (!recoveryCodes || recoveryCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCodesCopied(true);
      setTimeout(() => setCodesCopied(false), 2500);
    } catch {
      setError('Unable to copy recovery codes.');
    }
  };

  const handleDownloadRecoveryCodes = () => {
    if (!recoveryCodes || recoveryCodes.length === 0) return;
    const content = [
      'Resonance — Two-Factor Authentication Recovery Codes',
      `Generated: ${new Date().toISOString()}`,
      '',
      'Each code can be used ONCE if you lose access to your authenticator app.',
      'Keep this file in a secure offline location.',
      '',
      ...recoveryCodes.map((c, idx) => `${String(idx + 1).padStart(2, '0')}. ${c}`),
      '',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'resonance-2fa-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedOtp = otpCode.replace(/\D/g, '');
    if (hasPassword && !password) {
      setError('Current password is required.');
      return;
    }
    if (!/^\d{6}$/.test(cleanedOtp)) {
      setError('Enter a valid 6-digit authenticator code.');
      return;
    }

    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const res = await authApi.regenerateRecoveryCodes({
        password: hasPassword ? password : undefined,
        code: cleanedOtp,
      });
      setRecoveryCodes(res.recoveryCodes || []);
      setRemainingCodes((res.recoveryCodes || []).length);
      setCodesCopied(false);
      setActiveDialog('none');
      resetFormInputs();
      setSuccess(t('security.regeneratedSuccess'));
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not regenerate recovery codes.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCode = otpCode.trim();
    if (hasPassword && !password) {
      setError('Current password is required to disable 2FA.');
      return;
    }
    if (!trimmedCode) {
      setError('Enter a current 6-digit authenticator code or recovery code.');
      return;
    }

    const isSixDigit = /^\d{6}$/.test(trimmedCode.replace(/\s+/g, ''));
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      await authApi.disableTwoFactor({
        password: hasPassword ? password : undefined,
        ...(isSixDigit
          ? { code: trimmedCode.replace(/\s+/g, '') }
          : { recoveryCode: trimmedCode }),
      });
      setEnabled(false);
      setRemainingCodes(0);
      setRecoveryCodes(null);
      setActiveDialog('none');
      resetFormInputs();
      setSuccess(t('security.disabledSuccess'));
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not disable 2FA.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.container}>
      {(error || success) && (
        <div className={styles.feedback} aria-live="polite">
          {error && <Alert variant="error">{error}</Alert>}
          {success && !error && <Alert variant="success">{success}</Alert>}
        </div>
      )}

      <div className={styles.headerRow}>
        <div className={styles.headerInfo}>
          <div className={styles.titleLine}>
            <span className={styles.label}>{t('security.twoFactorTitle')}</span>
            {!loadingStatus && (
              <span
                className={`${styles.badge} ${enabled ? styles.badgeEnabled : styles.badgeDisabled}`}
              >
                <span className={styles.badgeDot} aria-hidden="true" />
                {enabled ? t('security.statusEnabled') : t('security.statusDisabled')}
              </span>
            )}
          </div>
          <span className={styles.desc}>
            {enabled
              ? t('security.twoFactorEnabledDesc', { count: remainingCodes })
              : t('security.twoFactorDisabledDesc')}
          </span>
        </div>

        <div className={styles.headerActions}>
          {!enabled && !setupData && (
            <Button onClick={handleBeginSetup} disabled={busy || loadingStatus}>
              {t('security.enable2fa')}
            </Button>
          )}
          {enabled && activeDialog === 'none' && (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setError(null);
                  setSuccess(null);
                  resetFormInputs();
                  setActiveDialog('regenerate');
                }}
                disabled={busy}
              >
                {t('security.regenerateCodes')}
              </Button>
              <Button
                variant="secondary"
                className={styles.dangerBtn}
                onClick={() => {
                  setError(null);
                  setSuccess(null);
                  resetFormInputs();
                  setActiveDialog('disable');
                }}
                disabled={busy}
              >
                {t('security.disable2fa')}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Step 1 & 2: Setup QR + Manual Key + Verify 6-Digit Code */}
      {setupData && !enabled && (
        <div className={styles.panel} data-testid="2fa-setup-panel">
          <div className={styles.panelHeader}>
            <div>
              <h3 className={styles.panelTitle}>{t('security.setupStep1Title')}</h3>
              <p className={styles.panelSubtitle}>{t('security.scanQrPrompt')}</p>
            </div>
            <Button variant="secondary" onClick={handleCancelSetup} disabled={busy}>
              {t('security.cancel')}
            </Button>
          </div>

          <div className={styles.setupGrid}>
            <div className={styles.qrFrame}>
              <img
                src={setupData.qrCodeDataUrl}
                alt="Two-Factor Authentication QR Code"
                className={styles.qrImage}
              />
            </div>

            <div className={styles.setupDetails}>
              <div className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>{t('security.manualKeyLabel')}</span>
                <div className={styles.secretBox}>
                  <code className={styles.secretCode} data-testid="2fa-manual-secret">
                    {setupData.secret}
                  </code>
                  <button
                    type="button"
                    className={styles.copyBtn}
                    onClick={handleCopyManualKey}
                  >
                    <Icon name="Copy" size={14} aria-hidden="true" />
                    {keyCopied ? t('security.copied') : t('security.copyKey')}
                  </button>
                </div>
              </div>

              <form className={styles.fieldGroup} onSubmit={handleVerifySetup} noValidate>
                <label htmlFor="tfa-setup-code" className={styles.fieldLabel}>
                  {t('security.setupStep2Title')}
                </label>
                <div className={styles.inlineForm}>
                  <input
                    id="tfa-setup-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder={t('security.enter6Digit')}
                    value={setupCode}
                    onChange={(e) => setSetupCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className={`${styles.input} ${styles.otpInput}`}
                    disabled={busy}
                  />
                  <Button type="submit" disabled={busy || setupCode.length !== 6}>
                    {busy ? t('security.verifying') : t('security.verifyAndActivate')}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* One-time Recovery Codes Display */}
      {recoveryCodes && recoveryCodes.length > 0 && (
        <div className={styles.recoveryPanel} data-testid="2fa-recovery-codes">
          <div>
            <h3 className={styles.panelTitle}>{t('security.saveRecoveryCodes')}</h3>
          </div>
          <div className={styles.warningBanner} role="alert">
            {t('security.recoveryWarningBanner')}
          </div>
          <div className={styles.recoveryGrid}>
            {recoveryCodes.map((code) => (
              <code key={code} className={styles.recoveryCode}>
                {code}
              </code>
            ))}
          </div>
          <div className={styles.recoveryActions}>
            <div className={styles.recoveryActionGroup}>
              <Button variant="secondary" onClick={handleCopyAllRecoveryCodes}>
                {codesCopied ? t('security.copied') : t('security.copyAllCodes')}
              </Button>
              <Button variant="secondary" onClick={handleDownloadRecoveryCodes}>
                {t('security.downloadCodes')}
              </Button>
            </div>
            <Button onClick={() => setRecoveryCodes(null)}>
              {t('security.savedCodesConfirm')}
            </Button>
          </div>
        </div>
      )}

      {/* Regenerate Recovery Codes Confirmation Panel */}
      {enabled && activeDialog === 'regenerate' && (
        <form
          className={styles.panel}
          onSubmit={handleRegenerateCodes}
          data-testid="2fa-regenerate-panel"
          noValidate
        >
          <div className={styles.panelHeader}>
            <div>
              <h3 className={styles.panelTitle}>{t('security.regenerateTitle')}</h3>
              <p className={styles.panelSubtitle}>{t('security.regenerateWarning')}</p>
            </div>
          </div>
          <div className={styles.formRowGrid}>
            {hasPassword && (
              <div className={styles.fieldGroup}>
                <label htmlFor="tfa-regen-password" className={styles.fieldLabel}>
                  {t('security.currentPassword')}
                </label>
                <input
                  id="tfa-regen-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder={t('security.currentPassword')}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={styles.input}
                  disabled={busy}
                  required
                />
              </div>
            )}
            <div className={styles.fieldGroup}>
              <label htmlFor="tfa-regen-otp" className={styles.fieldLabel}>
                {t('security.authenticatorCodeLabel')}
              </label>
              <input
                id="tfa-regen-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder={t('security.otpPlaceholder')}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className={styles.input}
                disabled={busy}
                required
              />
            </div>
          </div>
          <div className={styles.panelFooter}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setActiveDialog('none');
                resetFormInputs();
                setError(null);
              }}
              disabled={busy}
            >
              {t('security.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('security.verifying') : t('security.confirmRegenerate')}
            </Button>
          </div>
        </form>
      )}

      {/* Disable 2FA Confirmation Panel */}
      {enabled && activeDialog === 'disable' && (
        <form
          className={`${styles.panel} ${styles.panelDanger}`}
          onSubmit={handleDisable2fa}
          data-testid="2fa-disable-panel"
          noValidate
        >
          <div className={styles.panelHeader}>
            <div>
              <h3 className={styles.panelTitle}>{t('security.disableTitle')}</h3>
              <p className={styles.panelSubtitle}>{t('security.disableWarning')}</p>
            </div>
          </div>
          <div className={styles.formRowGrid}>
            {hasPassword && (
              <div className={styles.fieldGroup}>
                <label htmlFor="tfa-disable-password" className={styles.fieldLabel}>
                  {t('security.currentPassword')}
                </label>
                <input
                  id="tfa-disable-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder={t('security.currentPassword')}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={styles.input}
                  disabled={busy}
                  required
                />
              </div>
            )}
            <div className={styles.fieldGroup}>
              <label htmlFor="tfa-disable-otp" className={styles.fieldLabel}>
                {t('security.authenticatorCodeLabel')}
              </label>
              <input
                id="tfa-disable-otp"
                type="text"
                autoComplete="one-time-code"
                placeholder={t('security.otpPlaceholder')}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                className={styles.input}
                disabled={busy}
                required
              />
            </div>
          </div>
          <div className={styles.panelFooter}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setActiveDialog('none');
                resetFormInputs();
                setError(null);
              }}
              disabled={busy}
            >
              {t('security.cancel')}
            </Button>
            <Button type="submit" variant="secondary" className={styles.dangerBtn} disabled={busy}>
              {busy ? t('security.verifying') : t('security.confirmDisable')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
};

export default TwoFactorSecurityCard;
