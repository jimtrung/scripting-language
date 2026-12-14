import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icons/Icons';
import {
  premiumApi,
  formatVnd,
  computeYearlySavings,
  type BillingInterval,
  type PaymentProviderType,
  type PremiumBillingPlan,
  type PaymentRecord,
} from '../../api/premium.api';
import styles from './CheckoutPage.module.css';

function formatCountdown(expiresAt: string | null | undefined, expiredLabel: string): string {
  if (!expiresAt) return '--:--';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return expiredLabel;
  const totalSec = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `chk-${crypto.randomUUID()}`;
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const CheckoutPage = () => {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialInterval: BillingInterval =
    searchParams.get('interval') === 'yearly' || searchParams.get('interval') === 'annual'
      ? 'yearly'
      : 'monthly';
  const existingPaymentId = searchParams.get('paymentId');
  const vnpTxnRef = searchParams.get('vnp_TxnRef');
  const vnpSecureHash = searchParams.get('vnp_SecureHash');
  const mode = searchParams.get('mode') || 'checkout';

  const [plans, setPlans] = useState<PremiumBillingPlan[]>([]);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>(initialInterval);
  const initialProvider: PaymentProviderType =
    searchParams.get('provider') === 'momo' ? 'momo' : 'vnpay';
  const [provider, setProvider] = useState<PaymentProviderType>(initialProvider);
  const [payment, setPayment] = useState<PaymentRecord | null>(null);
  const [countdown, setCountdown] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());

  useEffect(() => {
    idempotencyKeyRef.current = createIdempotencyKey();
  }, [billingInterval, provider]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        setLoading(true);
        const plansData = await premiumApi.getPlans();
        if (!active) return;
        setPlans(plansData);

        if (vnpTxnRef && vnpSecureHash) {
          const vnpParams: Record<string, string> = {};
          searchParams.forEach((value, key) => {
            if (key.startsWith('vnp_')) {
              vnpParams[key] = value;
            }
          });
          const verified = await premiumApi.verifyVnpayReturn(vnpParams);
          if (active && verified?.payment) {
            setPayment(verified.payment);
            setSearchParams({
              interval: verified.payment.billingInterval === 'yearly' ? 'yearly' : 'monthly',
              paymentId: verified.payment.id,
            });
          }
        } else if (existingPaymentId) {
          const existing = await premiumApi.getPayment(existingPaymentId);
          if (active) setPayment(existing);
        }
      } catch (err: any) {
        if (active) {
          setError(err?.response?.data?.message || t('checkout.loadError'));
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    init();
    return () => {
      active = false;
    };
  }, [existingPaymentId, vnpTxnRef, vnpSecureHash, t]);

  const monthlyPlan = useMemo(
    () => plans.find((p) => p.billingInterval === 'monthly') || null,
    [plans],
  );
  const yearlyPlan = useMemo(
    () => plans.find((p) => p.billingInterval === 'yearly') || null,
    [plans],
  );
  const selectedPlan = billingInterval === 'yearly' ? yearlyPlan || monthlyPlan : monthlyPlan || yearlyPlan;

  const savings = useMemo(() => {
    if (!monthlyPlan || !yearlyPlan) {
      return { savedAmount: 0, savedPercent: 0, effectiveMonthly: 0 };
    }
    return computeYearlySavings(monthlyPlan.price, yearlyPlan.price);
  }, [monthlyPlan, yearlyPlan]);

  const refreshStatus = useCallback(async () => {
    if (!payment?.id) return;
    try {
      setRefreshing(true);
      const updated = await premiumApi.getPayment(payment.id);
      setPayment(updated);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('checkout.refreshError'));
    } finally {
      setRefreshing(false);
    }
  }, [payment?.id, t]);

  useEffect(() => {
    if (!payment) return;
    const expiredLabel = t('checkout.expiredCountdown');
    setCountdown(formatCountdown(payment.expiresAt, expiredLabel));

    const isPending = payment.status === 'Pending' || payment.status === 'Processing';
    if (!isPending) return;

    const tick = setInterval(() => {
      setCountdown(formatCountdown(payment.expiresAt, expiredLabel));
    }, 1000);

    const poll = setInterval(() => {
      refreshStatus();
    }, 5000);

    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [payment, refreshStatus, t]);

  const handleSubmit = async () => {
    if (!selectedPlan || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        billingInterval,
        provider,
        idempotencyKey: idempotencyKeyRef.current,
      };
      const res =
        mode === 'switch'
          ? await premiumApi.switchBillingInterval(payload)
          : mode === 'renew'
          ? await premiumApi.renew(payload)
          : await premiumApi.checkout(payload);

      if (res?.payment) {
        setPayment(res.payment);
        setSearchParams({
          interval: billingInterval,
          paymentId: res.payment.id,
        });
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || t('checkout.createError'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const statusClass =
    payment?.status === 'Succeeded'
      ? styles.statusSucceeded
      : payment?.status === 'Pending' || payment?.status === 'Processing'
      ? styles.statusPending
      : styles.statusFailed;

  const providerLabel = (p: string) =>
    p === 'vnpay' ? t('checkout.vnpayTitle') : p === 'momo' ? t('checkout.momoTitle') : t('checkout.vietqrTitle');

  const statusLabel = (s?: string) =>
    s ? t(`subscription.statuses.${s}`, { defaultValue: s }) : '—';

  if (loading) {
    return (
      <div className={styles.page}>
        <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>{t('checkout.loading')}</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <Link to="/premium" className={styles.backLink}>
        <Icon name="ChevronLeft" size={16} />
        <span>{t('checkout.backToPremium')}</span>
      </Link>

      <h1 className={styles.title}>
        {payment ? t('checkout.completeTitle') : t('checkout.title')}
      </h1>
      <p className={styles.subtitle}>
        {payment ? t('checkout.completeSubtitle') : t('checkout.subtitle')}
      </p>

      {error && <div className={styles.errorBox}>{error}</div>}

      {!payment ? (
        <div className={styles.grid}>
          <div className={styles.card}>
            <h2 className={styles.cardTitle}>{t('checkout.stepTitle')}</h2>

            <div className={styles.fieldGroup}>
              <span className={styles.label}>{t('checkout.intervalLabel')}</span>
              <div className={styles.optionRow}>
                {monthlyPlan && (
                  <button
                    type="button"
                    className={`${styles.optionBtn} ${billingInterval === 'monthly' ? styles.optionBtnActive : ''}`}
                    onClick={() => setBillingInterval('monthly')}
                  >
                    <span className={styles.optionTitle}>{t('checkout.monthlyOption')}</span>
                    <span className={styles.optionMeta}>
                      {formatVnd(monthlyPlan.price)}{t('premium.perMonth')}
                    </span>
                  </button>
                )}
                {yearlyPlan && (
                  <button
                    type="button"
                    className={`${styles.optionBtn} ${billingInterval === 'yearly' ? styles.optionBtnActive : ''}`}
                    onClick={() => setBillingInterval('yearly')}
                  >
                    <span className={styles.optionTitle}>{t('checkout.yearlyOption')}</span>
                    <span className={styles.optionMeta}>
                      {formatVnd(yearlyPlan.price)}{t('premium.perYear')}
                      {savings.savedPercent > 0
                        ? ` · ${t('premium.savePercent', { percent: savings.savedPercent })}`
                        : ''}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className={styles.fieldGroup} style={{ marginBottom: 0 }}>
              <span className={styles.label}>{t('checkout.paymentMethodLabel')}</span>
              <div className={styles.optionRow}>
                <button
                  type="button"
                  className={`${styles.optionBtn} ${provider === 'vnpay' ? styles.optionBtnActive : ''}`}
                  onClick={() => setProvider('vnpay')}
                >
                  <span className={styles.optionTitle}>{t('checkout.vnpayTitle')}</span>
                  <span className={styles.optionMeta}>{t('checkout.vnpayDesc')}</span>
                </button>
                <button
                  type="button"
                  className={`${styles.optionBtn} ${provider === 'momo' ? styles.optionBtnActive : ''}`}
                  onClick={() => setProvider('momo')}
                >
                  <span className={styles.optionTitle}>{t('checkout.momoTitle')}</span>
                  <span className={styles.optionMeta}>
                    {t('checkout.momoDesc', { defaultValue: 'Ví điện tử MoMo / QR' })}
                  </span>
                </button>
              </div>
            </div>
          </div>

          <aside className={styles.card}>
            <h2 className={styles.cardTitle}>{t('checkout.orderSummary')}</h2>
            <div className={styles.summaryLine}>
              <span>{t('checkout.subscriptionLabel')}</span>
              <strong>{t('premium.badge')}</strong>
            </div>
            <div className={styles.summaryLine}>
              <span>{t('checkout.billingIntervalLabel')}</span>
              <strong>
                {billingInterval === 'yearly'
                  ? t('checkout.yearlyDuration')
                  : t('checkout.monthlyDuration')}
              </strong>
            </div>
            <div className={styles.summaryLine}>
              <span>{t('checkout.paymentMethodLabel')}</span>
              <strong>{providerLabel(provider)}</strong>
            </div>
            {billingInterval === 'yearly' && savings.savedAmount > 0 && (
              <div className={styles.summaryLine} style={{ color: 'var(--accent-primary)' }}>
                <span>{t('checkout.annualSavings')}</span>
                <strong>-{formatVnd(savings.savedAmount)}</strong>
              </div>
            )}

            <div className={styles.summaryTotal}>
              <span>{t('checkout.totalDue')}</span>
              <span>{selectedPlan ? formatVnd(selectedPlan.price) : '—'}</span>
            </div>

            <button
              type="button"
              className={styles.primaryBtn}
              onClick={handleSubmit}
              disabled={submitting || !selectedPlan}
            >
              {submitting
                ? t('checkout.creatingSession')
                : t('checkout.proceedTo', { provider: providerLabel(provider) })}
            </button>

            <div className={styles.noticeBox}>{t('checkout.summaryNotice')}</div>
          </aside>
        </div>
      ) : (
        <div className={styles.card}>
          <div className={styles.statusRow}>
            <span className={`${styles.statusBadge} ${statusClass}`}>
              {statusLabel(payment.status)}
            </span>
            {(payment.status === 'Pending' || payment.status === 'Processing') && (
              <span className={styles.countdown}>
                {t('checkout.expiresIn', { time: countdown })}
              </span>
            )}
          </div>

          {payment.status === 'Succeeded' ? (
            <div>
              <h2 className={styles.cardTitle}>{t('checkout.confirmedTitle')}</h2>
              <p className={styles.subtitle}>
                {t('checkout.confirmedDesc', {
                  ref: payment.referenceCode,
                  amount: formatVnd(payment.amount),
                })}
              </p>
              <div className={styles.actionRow}>
                <Link to="/subscription" className={styles.primaryBtn} style={{ width: 'auto' }}>
                  {t('checkout.goToDashboard')}
                </Link>
                <Link to="/" className={styles.secondaryBtn}>
                  {t('checkout.startListening')}
                </Link>
              </div>
            </div>
          ) : payment.status === 'Failed' || payment.status === 'Expired' || payment.status === 'Cancelled' ? (
            <div>
              <h2 className={styles.cardTitle}>
                {t('checkout.paymentStatusTitle', { status: statusLabel(payment.status) })}
              </h2>
              <p className={styles.subtitle}>
                {payment.failureReason || t('checkout.failedFallback')}
              </p>
              <div className={styles.actionRow}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  style={{ width: 'auto' }}
                  onClick={() => {
                    setPayment(null);
                    setSearchParams({ interval: billingInterval });
                  }}
                >
                  {t('checkout.startNewPayment')}
                </button>
                <Link to="/subscription" className={styles.secondaryBtn}>
                  {t('checkout.viewPaymentHistory')}
                </Link>
              </div>
            </div>
          ) : (
            <div className={styles.qrLayout}>
              <div className={styles.qrBox}>
                {payment.qrCodeUrl ? (
                  <img
                    src={payment.qrCodeUrl}
                    alt="Payment QR Code"
                    className={styles.qrImage}
                  />
                ) : (
                  <div style={{ padding: 24, color: '#222', fontSize: 12, textAlign: 'center' }}>
                    {payment.checkoutUrl
                      ? t('checkout.qrGatewayHint')
                      : payment.bankInfo?.instructions || t('checkout.awaitingConfig')}
                  </div>
                )}
              </div>

              <div>
                <h2 className={styles.cardTitle}>
                  {payment.provider === 'vnpay'
                    ? t('checkout.vnpayHeading')
                    : payment.provider === 'momo'
                    ? t('checkout.momoHeading')
                    : t('checkout.vietqrHeading')}
                </h2>

                <div className={styles.detailList}>
                  <div className={styles.detailItem}>
                    <span className={styles.detailKey}>{t('checkout.amountLabel')}</span>
                    <span className={styles.detailVal}>{formatVnd(payment.amount)}</span>
                  </div>
                  <div className={styles.detailItem}>
                    <span className={styles.detailKey}>{t('checkout.referenceLabel')}</span>
                    <span className={styles.detailVal}>
                      {payment.referenceCode}
                      <button
                        type="button"
                        className={styles.copyBtn}
                        onClick={() => handleCopy('ref', payment.referenceCode)}
                      >
                        {copiedField === 'ref' ? t('checkout.copied') : t('checkout.copy')}
                      </button>
                    </span>
                  </div>

                  {payment.bankInfo?.bankName && (
                    <>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>{t('checkout.bankLabel')}</span>
                        <span className={styles.detailVal}>{payment.bankInfo.bankName}</span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>{t('checkout.accountNoLabel')}</span>
                        <span className={styles.detailVal}>
                          {payment.bankInfo.accountNo}
                          <button
                            type="button"
                            className={styles.copyBtn}
                            onClick={() => handleCopy('acct', payment.bankInfo!.accountNo || '')}
                          >
                            {copiedField === 'acct' ? t('checkout.copied') : t('checkout.copy')}
                          </button>
                        </span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>{t('checkout.accountHolderLabel')}</span>
                        <span className={styles.detailVal}>{payment.bankInfo.accountName}</span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>{t('checkout.transferContentLabel')}</span>
                        <span className={styles.detailVal}>
                          {payment.bankInfo.transferContent}
                          <button
                            type="button"
                            className={styles.copyBtn}
                            onClick={() => handleCopy('content', payment.bankInfo!.transferContent || '')}
                          >
                            {copiedField === 'content' ? t('checkout.copied') : t('checkout.copy')}
                          </button>
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <div className={styles.actionRow}>
                  {payment.checkoutUrl && (
                    <a
                      href={payment.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.primaryBtn}
                      style={{ width: 'auto', marginTop: 0 }}
                    >
                      {t('checkout.continueTo', { provider: providerLabel(payment.provider) })}
                      <Icon name="ArrowUpRight" size={14} />
                    </a>
                  )}
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={refreshStatus}
                    disabled={refreshing}
                  >
                    {refreshing ? t('checkout.checking') : t('checkout.refreshStatus')}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setPayment(null);
                      setSearchParams({ interval: billingInterval });
                    }}
                  >
                    {t('checkout.changeMethod')}
                  </button>
                </div>

                <div className={styles.noticeBox}>
                  {t('checkout.importantNotice', { ref: payment.referenceCode })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CheckoutPage;
