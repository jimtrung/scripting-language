import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  premiumApi,
  formatVnd,
  type MySubscriptionResponse,
  type PaymentRecord,
} from '../../api/premium.api';
import styles from './SubscriptionPage.module.css';

type TabKey = 'overview' | 'payments';

function statusBadgeClass(status?: string | null): string {
  const s = (status || '').toLowerCase();
  if (s === 'active' || s === 'succeeded') return styles.badgeActive;
  if (s === 'pending' || s === 'processing' || s === 'cancelled') return styles.badgeWarn;
  if (s === 'failed' || s === 'expired' || s === 'suspended') return styles.badgeDanger;
  return styles.badgeNeutral;
}

const SubscriptionPage = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTab: TabKey = searchParams.get('tab') === 'payments' ? 'payments' : 'overview';

  const [tab, setTab] = useState<TabKey>(initialTab);
  const [mySub, setMySub] = useState<MySubscriptionResponse | null>(null);
  const [subHistory, setSubHistory] = useState<any[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentsTotal, setPaymentsTotal] = useState(0);
  const [paymentPage, setPaymentPage] = useState(1);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [paymentProviderFilter, setPaymentProviderFilter] = useState('');
  const [paymentSort, setPaymentSort] = useState<'newest' | 'oldest' | 'amount_desc'>('newest');
  const [selectedPayment, setSelectedPayment] = useState<PaymentRecord | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const dateLocale = i18n.language?.startsWith('vi') ? 'vi-VN' : 'en-US';
  const statusLabel = (s?: string | null) =>
    s ? t(`subscription.statuses.${s}`, { defaultValue: s }) : '—';

  const loadCore = useCallback(async () => {
    try {
      setLoading(true);
      const [subRes, historyRes] = await Promise.all([
        premiumApi.getMySubscription(),
        premiumApi.getSubscriptionHistory().catch(() => []),
      ]);
      setMySub(subRes);
      setSubHistory(historyRes);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.message || t('subscription.loadError'),
      });
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadPayments = useCallback(async () => {
    try {
      const res = await premiumApi.getPaymentHistory({
        status: paymentStatusFilter || undefined,
        provider: paymentProviderFilter || undefined,
        page: paymentPage,
        pageSize: 10,
      });
      setPayments(res.items || []);
      setPaymentsTotal(res.total || 0);
    } catch {
      // ignore secondary error
    }
  }, [paymentPage, paymentStatusFilter, paymentProviderFilter]);

  useEffect(() => {
    loadCore();
  }, [loadCore]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const sortedPayments = useMemo(() => {
    const copy = [...payments];
    if (paymentSort === 'oldest') {
      copy.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    } else if (paymentSort === 'amount_desc') {
      copy.sort((a, b) => Number(b.amount) - Number(a.amount));
    } else {
      copy.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    return copy;
  }, [payments, paymentSort]);

  const handleCancel = async () => {
    if (!window.confirm(t('subscription.confirmCancel'))) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.cancel('User requested cancellation');
      setFeedback({ type: 'success', text: t('subscription.cancelSuccess') });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || t('subscription.cancelError') });
    } finally {
      setBusy(false);
    }
  };

  const handleReactivate = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.reactivate();
      setFeedback({ type: 'success', text: t('subscription.reactivateSuccess') });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || t('subscription.reactivateError') });
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchToMonthly = async () => {
    if (!window.confirm(t('subscription.confirmSwitchMonthly'))) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await premiumApi.switchBillingInterval({ billingInterval: 'monthly' });
      setFeedback({
        type: 'success',
        text: res.message || t('subscription.switchMonthlySuccess'),
      });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || t('subscription.switchMonthlyError') });
    } finally {
      setBusy(false);
    }
  };

  const sub = mySub?.subscription;
  const ent = mySub?.entitlements;
  const currentInterval = sub?.billingInterval === 'yearly' ? 'yearly' : 'monthly';
  const totalPages = Math.max(1, Math.ceil(paymentsTotal / 10));

  if (loading) {
    return (
      <div className={styles.page}>
        <p className={styles.emptyText}>{t('subscription.loading')}</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>{t('subscription.title')}</h1>
          <p className={styles.subtitle}>{t('subscription.subtitle')}</p>
        </div>
        <Link to="/premium" className={styles.primaryBtn}>
          {ent?.isPremium ? t('subscription.viewBenefits') : t('subscription.upgradeToPremium')}
        </Link>
      </div>

      {feedback && (
        <div
          className={`${styles.feedback} ${
            feedback.type === 'success' ? styles.feedbackSuccess : styles.feedbackError
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'overview'}
          className={`${styles.tabBtn} ${tab === 'overview' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('overview')}
        >
          {t('subscription.tabOverview')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'payments'}
          className={`${styles.tabBtn} ${tab === 'payments' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('payments')}
        >
          {t('subscription.tabPayments')}
        </button>
      </div>

      {tab === 'overview' && (
        <>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>
              <span>{t('subscription.membershipHeading')}</span>
              <span className={`${styles.badge} ${statusBadgeClass(ent?.status || 'Free')}`}>
                {ent?.isPremium ? statusLabel(ent.status) : t('subscription.free')}
              </span>
            </h2>

            <div className={styles.metaGrid}>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('subscription.membershipLabel')}</span>
                <span className={styles.metaValue}>
                  {ent?.isPremium ? t('premium.planHeading') : t('subscription.free')}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('subscription.billingInterval')}</span>
                <span className={styles.metaValue}>
                  {sub?.billingInterval
                    ? currentInterval === 'yearly'
                      ? t('premium.yearly')
                      : t('premium.monthly')
                    : '—'}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('subscription.amountPaid')}</span>
                <span className={styles.metaValue}>{sub ? formatVnd(sub.amountPaid) : '0 ₫'}</span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('subscription.startDate')}</span>
                <span className={styles.metaValue}>
                  {sub?.startDate ? new Date(sub.startDate).toLocaleDateString(dateLocale) : '—'}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('subscription.expirationDate')}</span>
                <span className={styles.metaValue}>
                  {ent?.expiresAt ? new Date(ent.expiresAt).toLocaleDateString(dateLocale) : '—'}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('subscription.nextBillingDate')}</span>
                <span className={styles.metaValue}>
                  {sub?.nextBillingDate
                    ? new Date(sub.nextBillingDate).toLocaleDateString(dateLocale)
                    : sub?.status === 'Cancelled'
                    ? t('subscription.endsAtPeriodEnd')
                    : '—'}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>{t('subscription.autoRenew')}</span>
                <span className={styles.metaValue}>
                  {sub?.autoRenew ? t('subscription.enabled') : t('subscription.disabled')}
                </span>
              </div>
              {sub?.pendingBillingInterval && (
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>{t('subscription.scheduledChange')}</span>
                  <span className={styles.metaValue}>
                    {t('subscription.switchScheduledText', {
                      interval:
                        sub.pendingBillingInterval === 'yearly'
                          ? t('premium.yearly')
                          : t('premium.monthly'),
                    })}
                  </span>
                </div>
              )}
            </div>

            {ent?.features && ent.features.length > 0 && (
              <div className={styles.featureChips}>
                {ent.features.map((code) => (
                  <span key={code} className={styles.chip}>
                    {t(`premium.features.${code}`, { defaultValue: code.replace(/_/g, ' ') })}
                  </span>
                ))}
              </div>
            )}

            <div className={styles.actions}>
              {!ent?.isPremium && (
                <Link to="/premium" className={styles.primaryBtn}>
                  {t('subscription.subscribeToPremium')}
                </Link>
              )}
              {sub && sub.status === 'Active' && (
                <>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => navigate(`/premium/checkout?interval=${currentInterval}&mode=renew`)}
                  >
                    {t('subscription.renewSubscription')}
                  </button>
                  {currentInterval === 'monthly' ? (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => navigate('/premium/checkout?interval=yearly&mode=switch')}
                    >
                      {t('subscription.switchToYearly')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={handleSwitchToMonthly}
                      disabled={busy}
                    >
                      {t('subscription.switchToMonthlyEnd')}
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={handleCancel}
                    disabled={busy}
                  >
                    {t('subscription.cancelSubscription')}
                  </button>
                </>
              )}
              {sub && sub.status === 'Cancelled' && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={handleReactivate}
                  disabled={busy}
                >
                  {t('subscription.reactivateSubscription')}
                </button>
              )}
              <button type="button" className={styles.secondaryBtn} onClick={() => setTab('payments')}>
                {t('subscription.viewPaymentHistory')}
              </button>
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>{t('subscription.historyHeading')}</h2>
            {subHistory.length === 0 ? (
              <p className={styles.emptyText}>{t('subscription.noHistory')}</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('subscription.colDate')}</th>
                      <th>{t('subscription.colEvent')}</th>
                      <th>{t('subscription.colStatus')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subHistory.map((row) => (
                      <tr key={row.id}>
                        <td>{new Date(row.createdAt).toLocaleString(dateLocale)}</td>
                        <td>{row.action || row.eventType}</td>
                        <td>
                          <span className={`${styles.badge} ${statusBadgeClass(row.newStatus)}`}>
                            {statusLabel(row.newStatus)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'payments' && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t('subscription.transactionsHeading')}</h2>

          <div className={styles.filterBar}>
            <select
              className={styles.select}
              value={paymentStatusFilter}
              onChange={(e) => {
                setPaymentPage(1);
                setPaymentStatusFilter(e.target.value);
              }}
            >
              <option value="">{t('subscription.allStatuses')}</option>
              <option value="Pending">{statusLabel('Pending')}</option>
              <option value="Succeeded">{statusLabel('Succeeded')}</option>
              <option value="Failed">{statusLabel('Failed')}</option>
              <option value="Expired">{statusLabel('Expired')}</option>
              <option value="Cancelled">{statusLabel('Cancelled')}</option>
              <option value="Refunded">{statusLabel('Refunded')}</option>
            </select>

            <select
              className={styles.select}
              value={paymentProviderFilter}
              onChange={(e) => {
                setPaymentPage(1);
                setPaymentProviderFilter(e.target.value);
              }}
            >
              <option value="">{t('subscription.allProviders')}</option>
              <option value="sepay">
                {t('checkout.sepayTitle', { defaultValue: 'Bank Transfer (SePay VietQR)' })}
              </option>
              <option value="momo">{t('checkout.momoTitle')}</option>
            </select>

            <select
              className={styles.select}
              value={paymentSort}
              onChange={(e) => setPaymentSort(e.target.value as any)}
            >
              <option value="newest">{t('subscription.sortNewest')}</option>
              <option value="oldest">{t('subscription.sortOldest')}</option>
              <option value="amount_desc">{t('subscription.sortHighest')}</option>
            </select>
          </div>

          {sortedPayments.length === 0 ? (
            <p className={styles.emptyText}>{t('subscription.noPayments')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t('subscription.colReference')}</th>
                    <th>{t('subscription.colDate')}</th>
                    <th>{t('subscription.colBilling')}</th>
                    <th>{t('subscription.colProvider')}</th>
                    <th>{t('subscription.colAmount')}</th>
                    <th>{t('subscription.colStatus')}</th>
                    <th>{t('subscription.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedPayments.map((p) => (
                    <tr key={p.id}>
                      <td>{p.referenceCode}</td>
                      <td>{new Date(p.createdAt).toLocaleString(dateLocale)}</td>
                      <td>
                        {t('premium.planHeading')} (
                        {p.billingInterval === 'yearly' ? t('premium.yearly') : t('premium.monthly')})
                      </td>
                      <td>
                        {p.provider === 'sepay'
                          ? t('checkout.sepayTitle', { defaultValue: 'Bank Transfer (SePay VietQR)' })
                          : p.provider === 'momo'
                          ? t('checkout.momoTitle')
                          : p.provider}
                      </td>
                      <td>{formatVnd(p.amount)}</td>
                      <td>
                        <span className={`${styles.badge} ${statusBadgeClass(p.status)}`}>
                          {statusLabel(p.status)}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => setSelectedPayment(p)}
                        >
                          {t('subscription.details')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className={styles.pagination}>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={paymentPage <= 1}
              onClick={() => setPaymentPage((p) => Math.max(1, p - 1))}
            >
              {t('subscription.prev')}
            </button>
            <span>{t('subscription.pageOf', { page: paymentPage, total: totalPages })}</span>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={paymentPage >= totalPages}
              onClick={() => setPaymentPage((p) => Math.min(totalPages, p + 1))}
            >
              {t('subscription.next')}
            </button>
          </div>

          {selectedPayment && (
            <div className={styles.card} style={{ marginTop: 16, marginBottom: 0 }}>
              <h3 className={styles.cardTitle}>
                <span>{t('subscription.receiptTitle', { ref: selectedPayment.referenceCode })}</span>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setSelectedPayment(null)}
                >
                  {t('subscription.close')}
                </button>
              </h3>
              <div className={styles.metaGrid}>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>{t('subscription.transactionId')}</span>
                  <span className={styles.metaValue}>{selectedPayment.providerTransId || selectedPayment.id}</span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>{t('subscription.colAmount')}</span>
                  <span className={styles.metaValue}>{formatVnd(selectedPayment.amount)}</span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>{t('subscription.paidAt')}</span>
                  <span className={styles.metaValue}>
                    {selectedPayment.paidAt
                      ? new Date(selectedPayment.paidAt).toLocaleString(dateLocale)
                      : '—'}
                  </span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>{t('subscription.colStatus')}</span>
                  <span className={styles.metaValue}>{statusLabel(selectedPayment.status)}</span>
                </div>
              </div>
              {selectedPayment.status === 'Pending' && (
                <Link
                  to={`/premium/checkout?interval=${selectedPayment.billingInterval === 'yearly' ? 'yearly' : 'monthly'}&paymentId=${selectedPayment.id}`}
                  className={styles.primaryBtn}
                >
                  {t('subscription.continuePending')}
                </Link>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default SubscriptionPage;
