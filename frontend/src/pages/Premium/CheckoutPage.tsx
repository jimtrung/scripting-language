import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/Icons/Icons';
import {
  premiumApi,
  formatVnd,
  computeAnnualSavings,
  type SubscriptionPlan,
  type PaymentRecord,
} from '../../api/premium.api';
import styles from './CheckoutPage.module.css';

function formatCountdown(expiresAt?: string | null): string {
  if (!expiresAt) return '--:--';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return '00:00 (Expired)';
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
  const [searchParams, setSearchParams] = useSearchParams();
  const initialPlanCode = searchParams.get('plan') || 'individual';
  const initialInterval = searchParams.get('interval') === 'annual' ? 'annual' : 'monthly';
  const existingPaymentId = searchParams.get('paymentId');
  const mode = searchParams.get('mode') || 'checkout'; // checkout | upgrade | renew

  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [selectedPlanCode, setSelectedPlanCode] = useState(initialPlanCode);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>(initialInterval);
  const [provider, setProvider] = useState<'bank_transfer' | 'momo'>('bank_transfer');
  const [payment, setPayment] = useState<PaymentRecord | null>(null);
  const [countdown, setCountdown] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());

  // Regenerate idempotency key when user changes plan/interval/provider before submitting
  useEffect(() => {
    idempotencyKeyRef.current = createIdempotencyKey();
  }, [selectedPlanCode, billingInterval, provider]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        setLoading(true);
        const plansData = await premiumApi.getPlans();
        if (!active) return;
        const paid = plansData.filter((p) => p.planType !== 'free');
        setPlans(paid);
        if (!paid.some((p) => p.code === selectedPlanCode) && paid.length > 0) {
          setSelectedPlanCode(paid[0].code);
        }

        if (existingPaymentId) {
          const existing = await premiumApi.getPayment(existingPaymentId);
          if (active) setPayment(existing);
        }
      } catch (err: any) {
        if (active) {
          setError(err?.response?.data?.message || 'Unable to load checkout information.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    init();
    return () => {
      active = false;
    };
  }, [existingPaymentId]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.code === selectedPlanCode) || plans[0] || null,
    [plans, selectedPlanCode],
  );

  const amount = useMemo(() => {
    if (!selectedPlan) return 0;
    return billingInterval === 'annual' ? selectedPlan.annualPrice : selectedPlan.monthlyPrice;
  }, [selectedPlan, billingInterval]);

  const savings = useMemo(
    () => (selectedPlan ? computeAnnualSavings(selectedPlan) : { savedAmount: 0, savedPercent: 0, effectiveMonthly: 0 }),
    [selectedPlan],
  );

  const refreshStatus = useCallback(async () => {
    if (!payment?.id) return;
    try {
      setRefreshing(true);
      const updated = await premiumApi.getPayment(payment.id);
      setPayment(updated);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to refresh payment status.');
    } finally {
      setRefreshing(false);
    }
  }, [payment?.id]);

  // Live countdown + automatic status polling while Pending / Processing
  useEffect(() => {
    if (!payment) return;
    setCountdown(formatCountdown(payment.expiresAt));

    const isPending = payment.status === 'Pending' || payment.status === 'Processing';
    if (!isPending) return;

    const tick = setInterval(() => {
      setCountdown(formatCountdown(payment.expiresAt));
    }, 1000);

    const poll = setInterval(() => {
      refreshStatus();
    }, 5000);

    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [payment, refreshStatus]);

  const handleSubmit = async () => {
    if (!selectedPlan || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        planCode: selectedPlan.code,
        billingInterval,
        provider,
        idempotencyKey: idempotencyKeyRef.current,
      };
      const res =
        mode === 'upgrade'
          ? await premiumApi.upgrade(payload)
          : mode === 'renew'
          ? await premiumApi.renew({
              billingInterval,
              provider,
              idempotencyKey: idempotencyKeyRef.current,
            })
          : await premiumApi.checkout(payload);

      setPayment(res.payment);
      setSearchParams({
        plan: selectedPlan.code,
        interval: billingInterval,
        paymentId: res.payment.id,
      });
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Unable to create payment session.');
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

  if (loading) {
    return (
      <div className={styles.page}>
        <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading checkout...</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <Link to="/premium" className={styles.backLink}>
        <Icon name="ChevronLeft" size={16} />
        <span>Back to Premium Plans</span>
      </Link>

      <h1 className={styles.title}>
        {payment ? 'Complete Your Payment' : 'Premium Checkout'}
      </h1>
      <p className={styles.subtitle}>
        {payment
          ? 'Your subscription will activate automatically once our server verifies your payment.'
          : 'Review your plan, choose a billing cycle, and select MoMo or VietQR bank transfer.'}
      </p>

      {error && <div className={styles.errorBox}>{error}</div>}

      {!payment ? (
        <div className={styles.grid}>
          <div className={styles.card}>
            <h2 className={styles.cardTitle}>1. Plan & Billing Cycle</h2>

            <div className={styles.fieldGroup}>
              <span className={styles.label}>Subscription Plan</span>
              <div className={styles.optionRow}>
                {plans.map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    className={`${styles.optionBtn} ${selectedPlanCode === plan.code ? styles.optionBtnActive : ''}`}
                    onClick={() => setSelectedPlanCode(plan.code)}
                  >
                    <span className={styles.optionTitle}>{plan.name}</span>
                    <span className={styles.optionMeta}>
                      {formatVnd(billingInterval === 'annual' ? plan.annualPrice : plan.monthlyPrice)}
                      /{billingInterval === 'annual' ? 'yr' : 'mo'}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <span className={styles.label}>Billing Period</span>
              <div className={styles.optionRow}>
                <button
                  type="button"
                  className={`${styles.optionBtn} ${billingInterval === 'monthly' ? styles.optionBtnActive : ''}`}
                  onClick={() => setBillingInterval('monthly')}
                >
                  <span className={styles.optionTitle}>Monthly</span>
                  <span className={styles.optionMeta}>
                    {selectedPlan ? formatVnd(selectedPlan.monthlyPrice) : '—'}/month
                  </span>
                </button>
                <button
                  type="button"
                  className={`${styles.optionBtn} ${billingInterval === 'annual' ? styles.optionBtnActive : ''}`}
                  onClick={() => setBillingInterval('annual')}
                >
                  <span className={styles.optionTitle}>Annual</span>
                  <span className={styles.optionMeta}>
                    {selectedPlan ? formatVnd(selectedPlan.annualPrice) : '—'}/year
                    {savings.savedPercent > 0 ? ` · Save ${savings.savedPercent}%` : ''}
                  </span>
                </button>
              </div>
            </div>

            <div className={styles.fieldGroup} style={{ marginBottom: 0 }}>
              <span className={styles.label}>Payment Method</span>
              <div className={styles.optionRow}>
                <button
                  type="button"
                  className={`${styles.optionBtn} ${provider === 'bank_transfer' ? styles.optionBtnActive : ''}`}
                  onClick={() => setProvider('bank_transfer')}
                >
                  <span className={styles.optionTitle}>VietQR / Bank Transfer</span>
                  <span className={styles.optionMeta}>Scan QR via any Vietnamese banking app</span>
                </button>
                <button
                  type="button"
                  className={`${styles.optionBtn} ${provider === 'momo' ? styles.optionBtnActive : ''}`}
                  onClick={() => setProvider('momo')}
                >
                  <span className={styles.optionTitle}>MoMo E-Wallet</span>
                  <span className={styles.optionMeta}>Redirect or scan with MoMo app</span>
                </button>
              </div>
            </div>
          </div>

          <aside className={styles.card}>
            <h2 className={styles.cardTitle}>Order Summary</h2>
            <div className={styles.summaryLine}>
              <span>Plan</span>
              <strong>{selectedPlan?.name || '—'}</strong>
            </div>
            <div className={styles.summaryLine}>
              <span>Billing Cycle</span>
              <strong>{billingInterval === 'annual' ? 'Annual (12 months)' : 'Monthly (1 month)'}</strong>
            </div>
            <div className={styles.summaryLine}>
              <span>Payment Method</span>
              <strong>{provider === 'momo' ? 'MoMo E-Wallet' : 'VietQR Bank Transfer'}</strong>
            </div>
            {billingInterval === 'annual' && savings.savedAmount > 0 && (
              <div className={styles.summaryLine} style={{ color: 'var(--accent-primary)' }}>
                <span>Annual Savings</span>
                <strong>-{formatVnd(savings.savedAmount)}</strong>
              </div>
            )}

            <div className={styles.summaryTotal}>
              <span>Total Due</span>
              <span>{formatVnd(amount)}</span>
            </div>

            <button
              type="button"
              className={styles.primaryBtn}
              onClick={handleSubmit}
              disabled={submitting || !selectedPlan}
            >
              {submitting ? 'Creating Payment Session...' : `Proceed to ${provider === 'momo' ? 'MoMo' : 'VietQR'} Payment`}
            </button>

            <div className={styles.noticeBox}>
              Student plan requires an approved student verification before checkout.
              All payments are verified server-side before activating entitlements.
            </div>
          </aside>
        </div>
      ) : (
        <div className={styles.card}>
          <div className={styles.statusRow}>
            <span className={`${styles.statusBadge} ${statusClass}`}>
              {payment.status}
            </span>
            {(payment.status === 'Pending' || payment.status === 'Processing') && (
              <span className={styles.countdown}>Expires in: {countdown}</span>
            )}
          </div>

          {payment.status === 'Succeeded' ? (
            <div>
              <h2 className={styles.cardTitle}>Payment Confirmed — Welcome to Premium!</h2>
              <p className={styles.subtitle}>
                Your payment ({payment.referenceCode}) of {formatVnd(payment.amount)} has been verified
                and your subscription is now active.
              </p>
              <div className={styles.actionRow}>
                <Link to="/subscription" className={styles.primaryBtn} style={{ width: 'auto' }}>
                  Go to Subscription Dashboard
                </Link>
                <Link to="/" className={styles.secondaryBtn}>
                  Start Listening
                </Link>
              </div>
            </div>
          ) : payment.status === 'Failed' || payment.status === 'Expired' || payment.status === 'Cancelled' ? (
            <div>
              <h2 className={styles.cardTitle}>Payment {payment.status}</h2>
              <p className={styles.subtitle}>
                {payment.failureReason || 'This payment session is no longer active. No Premium access was granted.'}
              </p>
              <div className={styles.actionRow}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  style={{ width: 'auto' }}
                  onClick={() => {
                    setPayment(null);
                    setSearchParams({ plan: selectedPlanCode, interval: billingInterval });
                  }}
                >
                  Start New Payment
                </button>
                <Link to="/subscription" className={styles.secondaryBtn}>
                  View Payment History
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
                    Use the MoMo checkout button to complete payment.
                  </div>
                )}
              </div>

              <div>
                <h2 className={styles.cardTitle}>
                  {payment.provider === 'momo' ? 'MoMo Payment Details' : 'VietQR Bank Transfer Instructions'}
                </h2>

                <div className={styles.detailList}>
                  <div className={styles.detailItem}>
                    <span className={styles.detailKey}>Amount</span>
                    <span className={styles.detailVal}>{formatVnd(payment.amount)}</span>
                  </div>
                  <div className={styles.detailItem}>
                    <span className={styles.detailKey}>Payment Reference</span>
                    <span className={styles.detailVal}>
                      {payment.referenceCode}
                      <button
                        type="button"
                        className={styles.copyBtn}
                        onClick={() => handleCopy('ref', payment.referenceCode)}
                      >
                        {copiedField === 'ref' ? 'Copied' : 'Copy'}
                      </button>
                    </span>
                  </div>

                  {payment.bankInfo && (
                    <>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>Bank</span>
                        <span className={styles.detailVal}>{payment.bankInfo.bankName}</span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>Account Number</span>
                        <span className={styles.detailVal}>
                          {payment.bankInfo.accountNo}
                          <button
                            type="button"
                            className={styles.copyBtn}
                            onClick={() => handleCopy('acct', payment.bankInfo!.accountNo)}
                          >
                            {copiedField === 'acct' ? 'Copied' : 'Copy'}
                          </button>
                        </span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>Account Holder</span>
                        <span className={styles.detailVal}>{payment.bankInfo.accountName}</span>
                      </div>
                      <div className={styles.detailItem}>
                        <span className={styles.detailKey}>Transfer Content</span>
                        <span className={styles.detailVal}>
                          {payment.bankInfo.transferContent}
                          <button
                            type="button"
                            className={styles.copyBtn}
                            onClick={() => handleCopy('content', payment.bankInfo!.transferContent)}
                          >
                            {copiedField === 'content' ? 'Copied' : 'Copy'}
                          </button>
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <div className={styles.actionRow}>
                  {payment.provider === 'momo' && payment.checkoutUrl && (
                    <a
                      href={payment.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.primaryBtn}
                      style={{ width: 'auto', marginTop: 0 }}
                    >
                      Open MoMo Checkout
                      <Icon name="ArrowUpRight" size={14} />
                    </a>
                  )}
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={refreshStatus}
                    disabled={refreshing}
                  >
                    {refreshing ? 'Checking...' : 'Refresh Payment Status'}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setPayment(null);
                      setSearchParams({ plan: selectedPlanCode, interval: billingInterval });
                    }}
                  >
                    Change Method
                  </button>
                </div>

                <div className={styles.noticeBox}>
                  <strong>Important:</strong> Keep the exact transfer content ({payment.referenceCode}).
                  Generating a QR code does not activate Premium until our backend verifies the received payment.
                  This page automatically checks every 5 seconds.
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
