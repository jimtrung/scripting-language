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
import {
  discountApi,
  type DiscountValidationResult,
} from '../../api/discount.api';
import { useAuth } from '../../hooks/useAuth';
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
  const { getProfile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialInterval: BillingInterval =
    searchParams.get('interval') === 'yearly' || searchParams.get('interval') === 'annual'
      ? 'yearly'
      : 'monthly';
  const existingPaymentId = searchParams.get('paymentId');
  const mode = searchParams.get('mode') || 'checkout';

  const initialProviderParam = (searchParams.get('provider') || '').toLowerCase();
  const [plans, setPlans] = useState<PremiumBillingPlan[]>([]);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>(initialInterval);
  const [provider, setProvider] = useState<PaymentProviderType>(
    initialProviderParam === 'momo' ? 'momo' : 'sepay',
  );
  const [payment, setPayment] = useState<PaymentRecord | null>(null);
  const [countdown, setCountdown] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Server-validated discount state
  const [discountInput, setDiscountInput] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState<DiscountValidationResult | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [validatingDiscount, setValidatingDiscount] = useState(false);

  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());

  useEffect(() => {
    idempotencyKeyRef.current = createIdempotencyKey();
  }, [billingInterval, provider, appliedDiscount?.code]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        setLoading(true);
        const plansData = await premiumApi.getPlans();
        if (!active) return;
        setPlans(plansData);

        if (existingPaymentId) {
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
  }, [existingPaymentId, t]);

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

  const basePlanPrice = appliedDiscount
    ? appliedDiscount.originalAmount
    : selectedPlan
    ? selectedPlan.price
    : null;
  const showAnnualSavingsBreakdown =
    billingInterval === 'yearly' && Boolean(monthlyPlan) && savings.savedAmount > 0;
  const displayOriginalPrice = showAnnualSavingsBreakdown
    ? monthlyPlan!.price * 12
    : basePlanPrice;
  const finalAmount = appliedDiscount
    ? appliedDiscount.finalAmount
    : selectedPlan
    ? selectedPlan.price
    : null;
  const isFreeCheckout = finalAmount !== null && finalAmount <= 0;

  // Re-validate applied discount whenever billing interval changes
  const applyDiscountCode = useCallback(
    async (rawCode?: string) => {
      const code = (rawCode ?? discountInput).trim().toUpperCase();
      if (!code) {
        setDiscountError(
          t('checkout.discountEnterPrompt', { defaultValue: 'Please enter a discount code.' }),
        );
        return;
      }
      setValidatingDiscount(true);
      setDiscountError(null);
      try {
        const result = await discountApi.validateCode({
          code,
          billingInterval,
        });
        setAppliedDiscount(result);
        setDiscountInput(result.code);
      } catch (err: any) {
        setAppliedDiscount(null);
        setDiscountError(
          err?.response?.data?.message ||
            t('checkout.discountInvalidFallback', {
              defaultValue: 'Invalid or ineligible discount code.',
            }),
        );
      } finally {
        setValidatingDiscount(false);
      }
    },
    [discountInput, billingInterval],
  );

  const appliedCodeRef = useRef<string | null>(null);
  appliedCodeRef.current = appliedDiscount?.code || null;

  useEffect(() => {
    if (appliedCodeRef.current && !payment) {
      applyDiscountCode(appliedCodeRef.current);
    }
  }, [billingInterval]);

  const handleRemoveDiscount = () => {
    setAppliedDiscount(null);
    setDiscountError(null);
    setDiscountInput('');
  };

  const refreshStatus = useCallback(async () => {
    if (!payment?.id) return;
    try {
      setRefreshing(true);
      const updated = await premiumApi.getPayment(payment.id);
      setPayment(updated);
      if (updated?.status === 'Succeeded') {
        getProfile().catch(() => {});
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || t('checkout.refreshError'));
    } finally {
      setRefreshing(false);
    }
  }, [payment?.id, getProfile, t]);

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
      if (typeof document !== 'undefined' && document.hidden) return;
      refreshStatus();
    }, 3000);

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
        ...(appliedDiscount?.code ? { discountCode: appliedDiscount.code } : {}),
      };
      const res =
        mode === 'switch'
          ? await premiumApi.switchBillingInterval(payload)
          : mode === 'renew'
          ? await premiumApi.renew(payload)
          : await premiumApi.checkout(payload);

      if (res?.payment) {
        setPayment(res.payment);
        if (res.activatedImmediately || res.payment.status === 'Succeeded') {
          getProfile().catch(() => {});
        }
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
    p === 'sepay'
      ? t('checkout.sepayTitle', { defaultValue: 'Bank Transfer (SePay VietQR)' })
      : p === 'momo'
      ? t('checkout.momoTitle')
      : p.toUpperCase();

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
              {isFreeCheckout ? (
                <div className={styles.discountFeedbackOk} role="status">
                  <span>
                    {t('checkout.freeCheckoutHint', {
                      defaultValue:
                        'Total due is 0 ₫. No payment is required — your Premium privileges will be activated immediately.',
                    })}
                  </span>
                </div>
              ) : (
                <div className={styles.optionRow}>
                  <button
                    type="button"
                    className={`${styles.optionBtn} ${provider === 'sepay' ? styles.optionBtnActive : ''}`}
                    aria-pressed={provider === 'sepay'}
                    onClick={() => setProvider('sepay')}
                  >
                    <span className={styles.optionTitle}>
                      {t('checkout.sepayTitle', { defaultValue: 'Bank Transfer (SePay VietQR)' })}
                    </span>
                    <span className={styles.optionMeta}>
                      {t('checkout.sepayDesc', {
                        defaultValue:
                          'Scan VietQR with any Vietnamese banking app — automatic confirmation via SePay',
                      })}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.optionBtn} ${provider === 'momo' ? styles.optionBtnActive : ''}`}
                    aria-pressed={provider === 'momo'}
                    onClick={() => setProvider('momo')}
                  >
                    <span className={styles.optionTitle}>{t('checkout.momoTitle')}</span>
                    <span className={styles.optionMeta}>
                      {t('checkout.momoDesc', { defaultValue: 'Pay securely via MoMo E-Wallet / QR' })}
                    </span>
                  </button>
                </div>
              )}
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
              <strong>
                {isFreeCheckout
                  ? t('checkout.noPaymentRequired', { defaultValue: 'No payment required' })
                  : providerLabel(provider)}
              </strong>
            </div>
            <div className={styles.summaryLine}>
              <span>
                {showAnnualSavingsBreakdown
                  ? t('checkout.originalPriceYearly', { defaultValue: 'Original price (12 months)' })
                  : t('checkout.originalPrice', { defaultValue: 'Original price' })}
              </span>
              <strong>
                {displayOriginalPrice !== null ? formatVnd(displayOriginalPrice) : '—'}
              </strong>
            </div>

            <div className={styles.discountBox}>
              <span className={styles.label} style={{ marginBottom: 6 }}>
                {t('checkout.discountCodeLabel', { defaultValue: 'Discount Code' })}
              </span>
              <div className={styles.discountInputRow}>
                <input
                  type="text"
                  className={styles.discountInput}
                  placeholder={t('checkout.discountCodePlaceholder', { defaultValue: 'ENTER CODE' })}
                  aria-label={t('checkout.discountCodeLabel', { defaultValue: 'Discount code' })}
                  value={discountInput}
                  onChange={(e) => {
                    setDiscountInput(e.target.value.toUpperCase());
                    if (discountError) setDiscountError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyDiscountCode();
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.discountApplyBtn}
                  disabled={validatingDiscount || !discountInput.trim()}
                  onClick={() => applyDiscountCode()}
                >
                  {validatingDiscount
                    ? t('checkout.discountChecking', { defaultValue: 'Checking...' })
                    : t('checkout.discountApply', { defaultValue: 'Apply' })}
                </button>
              </div>

              {appliedDiscount && (
                <div className={styles.discountFeedbackOk} role="status">
                  <span>
                    {t('checkout.discountApplied', {
                      code: appliedDiscount.code,
                      saving:
                        appliedDiscount.discountType === 'percentage'
                          ? t('checkout.discountPercentOff', {
                              percent: appliedDiscount.discountValue,
                              defaultValue: `${appliedDiscount.discountValue}% off`,
                            })
                          : `-${formatVnd(appliedDiscount.discountAmount)}`,
                      defaultValue: `Code ${appliedDiscount.code} applied (${
                        appliedDiscount.discountType === 'percentage'
                          ? `${appliedDiscount.discountValue}% off`
                          : `-${formatVnd(appliedDiscount.discountAmount)}`
                      })`,
                    })}
                  </span>
                  <button
                    type="button"
                    className={styles.discountRemoveBtn}
                    onClick={handleRemoveDiscount}
                  >
                    {t('checkout.discountRemove', { defaultValue: 'Remove' })}
                  </button>
                </div>
              )}

              {discountError && (
                <div className={styles.discountFeedbackErr} role="alert">
                  {discountError}
                </div>
              )}
            </div>

            {showAnnualSavingsBreakdown && (
              <div className={styles.summaryLine} style={{ color: 'var(--accent-primary)' }}>
                <span>
                  {t('checkout.annualSavings')} ({savings.savedPercent}%)
                </span>
                <strong>-{formatVnd(savings.savedAmount)}</strong>
              </div>
            )}

            {appliedDiscount && (
              <div className={styles.summaryLine} style={{ color: 'var(--status-success)' }}>
                <span>
                  {t('checkout.discountLine', {
                    code: appliedDiscount.code,
                    defaultValue: `Discount (${appliedDiscount.code})`,
                  })}
                </span>
                <strong>-{formatVnd(appliedDiscount.discountAmount)}</strong>
              </div>
            )}

            <div className={styles.summaryTotal}>
              <span>{t('checkout.totalDue')}</span>
              <span>{finalAmount !== null ? formatVnd(finalAmount) : '—'}</span>
            </div>

            <button
              type="button"
              className={styles.primaryBtn}
              onClick={handleSubmit}
              disabled={submitting || !selectedPlan}
            >
              {submitting
                ? isFreeCheckout
                  ? t('checkout.activatingPremium', { defaultValue: 'Activating Premium...' })
                  : t('checkout.creatingSession')
                : isFreeCheckout
                ? t('checkout.claimFreePremium', { defaultValue: 'Claim Premium Now (0 ₫)' })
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
              <h2 className={styles.cardTitle}>
                {Number(payment.amount) <= 0
                  ? t('checkout.freeConfirmedTitle', {
                      defaultValue: 'Premium Activated — Welcome to Premium!',
                    })
                  : t('checkout.confirmedTitle')}
              </h2>
              <p className={styles.subtitle}>
                {Number(payment.amount) <= 0
                  ? t('checkout.freeConfirmedDesc', {
                      ref: payment.referenceCode,
                      defaultValue: `Your 0 ₫ order (${payment.referenceCode}) has been confirmed. All Premium privileges are now active immediately.`,
                    })
                  : t('checkout.confirmedDesc', {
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
                  {payment.provider === 'sepay'
                    ? t('checkout.sepayHeading', { defaultValue: 'SePay VietQR Bank Transfer' })
                    : t('checkout.momoHeading')}
                </h2>

                <div className={styles.detailList}>
                  <div className={styles.detailItem}>
                    <span className={styles.detailKey}>{t('checkout.amountLabel')}</span>
                    <span className={styles.detailVal}>
                      {formatVnd(payment.amount)}
                      <button
                        type="button"
                        className={styles.copyBtn}
                        onClick={() =>
                          handleCopy('amount', String(Math.round(Number(payment.amount))))
                        }
                      >
                        {copiedField === 'amount' ? t('checkout.copied') : t('checkout.copy')}
                      </button>
                    </span>
                  </div>

                  {payment.provider === 'sepay' && payment.bankInfo?.bankName ? (
                    <>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>
                          {t('checkout.bankLabel', { defaultValue: 'Bank' })}
                        </span>
                        <span className={styles.detailVal}>
                          {payment.bankInfo.bankName}
                          {payment.bankInfo.env === 'sandbox'
                            ? ` (${t('checkout.sandboxBadge', { defaultValue: 'Test Mode (Sandbox)' })})`
                            : ''}
                        </span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>
                          {t('checkout.accountHolderLabel', { defaultValue: 'Account Holder' })}
                        </span>
                        <span className={styles.detailVal}>{payment.bankInfo.accountName}</span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>
                          {t('checkout.accountNoLabel', { defaultValue: 'Account Number' })}
                        </span>
                        <span className={styles.detailVal}>
                          {payment.bankInfo.accountNumber || payment.bankInfo.accountNo}
                          <button
                            type="button"
                            className={styles.copyBtn}
                            onClick={() =>
                              handleCopy(
                                'acct',
                                payment.bankInfo!.accountNumber ||
                                  payment.bankInfo!.accountNo ||
                                  '',
                              )
                            }
                          >
                            {copiedField === 'acct' ? t('checkout.copied') : t('checkout.copy')}
                          </button>
                        </span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>
                          {t('checkout.transferContentLabel', {
                            defaultValue: 'Transfer Description',
                          })}
                        </span>
                        <span className={styles.detailVal}>
                          {payment.bankInfo.transferContent || payment.referenceCode}
                          <button
                            type="button"
                            className={styles.copyBtn}
                            onClick={() =>
                              handleCopy(
                                'content',
                                payment.bankInfo!.transferContent || payment.referenceCode,
                              )
                            }
                          >
                            {copiedField === 'content' ? t('checkout.copied') : t('checkout.copy')}
                          </button>
                        </span>
                      </div>
                    </>
                  ) : (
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
                  )}
                </div>

                <div className={styles.discountFeedbackOk} role="status" style={{ marginBottom: 14 }}>
                  <span>
                    {payment.provider === 'sepay'
                      ? t('checkout.waitingSepayConfirmation', {
                          defaultValue: 'Waiting for automatic SePay bank transfer confirmation...',
                        })
                      : t('checkout.waitingConfirmation', {
                          defaultValue: 'Waiting for automatic payment confirmation...',
                        })}
                  </span>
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
                    {t('checkout.changeMethod', { defaultValue: 'Change Method' })}
                  </button>
                </div>

                <div className={styles.noticeBox}>
                  {payment.provider === 'sepay'
                    ? t('checkout.importantSepayNotice', { ref: payment.referenceCode })
                    : t('checkout.importantNotice', { ref: payment.referenceCode })}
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
