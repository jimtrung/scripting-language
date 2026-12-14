import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  premiumApi,
  formatVnd,
  type PremiumBillingPlan,
  type PaymentRecord,
} from '../../api/premium.api';
import { AdminDialog } from './components/AdminDialog';
import { AdminPagination } from './components/AdminPagination';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import { useAdminToast } from './components/AdminToast';
import styles from './AdminLayout.module.css';

type SubTab = 'plans' | 'subscriptions' | 'payments';
const PAGE_SIZE = 10;

const AdminPremiumSection = () => {
  const { t } = useTranslation();
  const { notify } = useAdminToast();
  const [subTab, setSubTab] = useState<SubTab>('plans');
  const [plans, setPlans] = useState<PremiumBillingPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<any[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);

  const [subSearch, setSubSearch] = useState('');
  const [subPage, setSubPage] = useState(1);
  const [payStatusFilter, setPayStatusFilter] = useState('');
  const [payPage, setPayPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Accessible Dialog States (replaces all window.prompt calls)
  const [priceModal, setPriceModal] = useState<{ plan: PremiumBillingPlan; value: string; err: string } | null>(null);
  const [suspendModal, setSuspendModal] = useState<{ sub: any; reason: string } | null>(null);
  const [reconcileModal, setReconcileModal] = useState<{ payment: PaymentRecord; notes: string } | null>(null);
  const [refundModal, setRefundModal] = useState<{ payment: PaymentRecord; amount: string; reason: string; err: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [plansData, subsData, paymentsData] = await Promise.all([
        premiumApi.adminGetPlans(),
        premiumApi.adminGetSubscriptions({ search: subSearch || undefined }),
        premiumApi.adminGetPayments({ status: payStatusFilter || undefined }),
      ]);
      setPlans(plansData);
      setSubscriptions(subsData);
      setPayments(paymentsData);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load Premium management data.');
    } finally {
      setLoading(false);
    }
  }, [subSearch, payStatusFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    setSubPage(1);
  }, [subSearch]);

  useEffect(() => {
    setPayPage(1);
  }, [payStatusFilter]);

  const pagedSubs = useMemo(
    () => subscriptions.slice((subPage - 1) * PAGE_SIZE, subPage * PAGE_SIZE),
    [subscriptions, subPage],
  );
  const pagedPayments = useMemo(
    () => payments.slice((payPage - 1) * PAGE_SIZE, payPage * PAGE_SIZE),
    [payments, payPage],
  );

  const handleTogglePlanActive = async (plan: PremiumBillingPlan) => {
    setBusyId(plan.id);
    try {
      await premiumApi.adminUpdatePlan(plan.id, { isActive: !plan.isActive });
      notify(`${plan.name} is now ${!plan.isActive ? 'active' : 'inactive'}.`, 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to update billing option.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSavePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!priceModal) return;
    const price = Number(priceModal.value);
    if (!Number.isFinite(price) || price <= 0) {
      setPriceModal({ ...priceModal, err: 'Enter a valid positive VND price.' });
      return;
    }
    setBusyId(priceModal.plan.id);
    try {
      await premiumApi.adminUpdatePlan(priceModal.plan.id, { price });
      notify(`Updated ${priceModal.plan.name} to ${formatVnd(price)}.`, 'success');
      setPriceModal(null);
      await loadAll();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to update price.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmSuspend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendModal) return;
    setBusyId(suspendModal.sub.id);
    try {
      await premiumApi.adminSuspendSubscription(
        suspendModal.sub.id,
        suspendModal.reason.trim() || 'Administrative action',
      );
      notify(`Suspended subscription for ${suspendModal.sub.username}.`, 'success');
      setSuspendModal(null);
      await loadAll();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to suspend subscription.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReactivateSub = async (sub: any) => {
    setBusyId(sub.id);
    try {
      await premiumApi.adminReactivateSubscription(sub.id);
      notify(`Reactivated subscription for ${sub.username}.`, 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to reactivate subscription.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcileModal) return;
    setBusyId(reconcileModal.payment.id);
    try {
      await premiumApi.adminReconcilePayment(
        reconcileModal.payment.id,
        reconcileModal.notes.trim() || 'Verified by administrator',
      );
      notify(`Payment ${reconcileModal.payment.referenceCode} reconciled and activated.`, 'success');
      setReconcileModal(null);
      await loadAll();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to reconcile payment.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundModal) return;
    const amt = Number(refundModal.amount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > Number(refundModal.payment.amount)) {
      setRefundModal({
        ...refundModal,
        err: `Amount must be between 1 and ${Number(refundModal.payment.amount).toLocaleString()} VND.`,
      });
      return;
    }
    setBusyId(refundModal.payment.id);
    try {
      await premiumApi.adminRefundPayment(
        refundModal.payment.id,
        amt,
        refundModal.reason.trim() || 'Customer refund request',
      );
      notify(`Refund of ${formatVnd(amt)} recorded for ${refundModal.payment.referenceCode}.`, 'success');
      setRefundModal(null);
      await loadAll();
    } catch (err: any) {
      notify(err?.response?.data?.message || 'Failed to record refund.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const statusBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s === 'active' || s === 'succeeded') return styles.badgeSuccess;
    if (s === 'processing') return styles.badgeInfo;
    if (s === 'pending' || s === 'cancelled' || s === 'partiallyrefunded' || s === 'pastdue') {
      return styles.badgeWarn;
    }
    if (s === 'failed' || s === 'expired' || s === 'suspended' || s === 'refunded') {
      return styles.badgeDanger;
    }
    return '';
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.premium.overline')}</span>
          <h2 className={styles.pageTitle}>{t('admin.premium.title')}</h2>
          <p className={styles.pageSub}>{t('admin.premium.subtitle')}</p>
        </div>
        <div className={styles.tabStrip} role="tablist" aria-label="Premium management tabs">
          {(
            [
              ['plans', t('admin.premium.tabPricing')],
              ['subscriptions', t('admin.premium.tabSubscriptions')],
              ['payments', t('admin.premium.tabPayments')],
            ] as [SubTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={subTab === key}
              className={`${styles.tabBtn} ${subTab === key ? styles.tabBtnActive : ''}`}
              onClick={() => setSubTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={loadAll} />}

      {loading ? (
        <AdminLoadingSkeleton rows={5} />
      ) : subTab === 'plans' ? (
        plans.length === 0 ? (
          <AdminEmptyState
            icon="Headphones"
            title={t('admin.premium.emptyPlansTitle')}
            description={t('admin.premium.emptyPlansDesc')}
          />
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t('admin.premium.colBillingOption')}</th>
                  <th>{t('admin.premium.colInterval')}</th>
                  <th>{t('admin.premium.colDuration')}</th>
                  <th>{t('admin.premium.colPrice')}</th>
                  <th>{t('admin.common.status')}</th>
                  <th>{t('admin.common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong></td>
                    <td>
                      <span className={styles.badge}>
                        {p.billingInterval === 'yearly' ? t('premium.yearly') : t('premium.monthly')}
                      </span>
                    </td>
                    <td className={styles.monoCell}>
                      {p.durationMonths} {p.durationMonths === 1 ? t('premium.monthUnit') : t('premium.monthsUnit')}
                    </td>
                    <td className={styles.monoCell}>{formatVnd(p.price)}</td>
                    <td>
                      <span className={`${styles.badge} ${p.isActive ? styles.badgeAccent : styles.badgeWarn}`}>
                        {p.isActive ? t('admin.premium.active') : t('admin.premium.inactive')}
                      </span>
                    </td>
                    <td>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.btn}
                          disabled={busyId === p.id}
                          onClick={() => setPriceModal({ plan: p, value: String(p.price), err: '' })}
                        >
                          {t('admin.premium.editPrice')}
                        </button>
                        <button
                          type="button"
                          className={styles.btn}
                          disabled={busyId === p.id}
                          onClick={() => handleTogglePlanActive(p)}
                        >
                          {p.isActive ? t('admin.premium.deactivate') : t('admin.premium.activate')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : subTab === 'subscriptions' ? (
        <>
          <div className={styles.filterRow}>
            <input
              type="search"
              className={styles.input}
              aria-label="Search subscriptions"
              placeholder={t('admin.premium.searchSubsPlaceholder')}
              value={subSearch}
              onChange={(e) => setSubSearch(e.target.value)}
            />
          </div>
          {subscriptions.length === 0 ? (
            <AdminEmptyState
              icon="Users"
              title={t('admin.premium.emptySubsTitle')}
              description={t('admin.premium.emptySubsDesc')}
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t('admin.users.colUser')}</th>
                    <th>{t('admin.premium.colBilling')}</th>
                    <th>{t('admin.common.status')}</th>
                    <th>{t('admin.premium.colExpires')}</th>
                    <th>{t('admin.common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedSubs.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{s.username}</div>
                        <div className={styles.monoCell}>{s.email}</div>
                      </td>
                      <td>Premium ({s.billingInterval === 'yearly' ? t('premium.yearly') : t('premium.monthly')})</td>
                      <td>
                        <span className={`${styles.badge} ${statusBadge(s.status)}`}>
                          {t(`subscription.statuses.${s.status}`, { defaultValue: s.status })}
                        </span>
                      </td>
                      <td className={styles.monoCell}>
                        {s.endDate ? new Date(s.endDate).toLocaleDateString() : '—'}
                      </td>
                      <td>
                        {s.status === 'Suspended' ? (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnPrimary}`}
                            disabled={busyId === s.id}
                            onClick={() => handleReactivateSub(s)}
                          >
                            {t('admin.premium.reactivate')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnDanger}`}
                            disabled={busyId === s.id}
                            onClick={() => setSuspendModal({ sub: s, reason: '' })}
                          >
                            {t('admin.premium.suspend')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <AdminPagination
                page={subPage}
                pageSize={PAGE_SIZE}
                total={subscriptions.length}
                onPageChange={setSubPage}
              />
            </div>
          )}
        </>
      ) : (
        <>
          <div className={styles.filterRow}>
            <select
              className={styles.select}
              aria-label="Filter payments by status"
              value={payStatusFilter}
              onChange={(e) => setPayStatusFilter(e.target.value)}
            >
              <option value="">{t('subscription.allStatuses')}</option>
              <option value="Pending">{t('subscription.statuses.Pending')}</option>
              <option value="Succeeded">{t('subscription.statuses.Succeeded')}</option>
              <option value="Failed">{t('subscription.statuses.Failed')}</option>
              <option value="Expired">{t('subscription.statuses.Expired')}</option>
              <option value="Refunded">{t('subscription.statuses.Refunded')}</option>
            </select>
          </div>
          {payments.length === 0 ? (
            <AdminEmptyState
              icon="Headphones"
              title={t('admin.premium.emptyPaymentsTitle')}
              description={t('admin.premium.emptyPaymentsDesc')}
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t('admin.premium.colReference')}</th>
                    <th>{t('admin.users.colUser')}</th>
                    <th>{t('admin.premium.colProvider')}</th>
                    <th>{t('admin.premium.colAmount')}</th>
                    <th>{t('admin.common.status')}</th>
                    <th>{t('admin.common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedPayments.map((p) => (
                    <tr key={p.id}>
                      <td className={styles.monoCell}>{p.referenceCode}</td>
                      <td>{p.username || p.userId}</td>
                      <td><span className={styles.badge}>{p.provider}</span></td>
                      <td className={styles.monoCell}>{formatVnd(p.amount)}</td>
                      <td>
                        <span className={`${styles.badge} ${statusBadge(p.status)}`}>
                          {t(`subscription.statuses.${p.status}`, { defaultValue: p.status })}
                        </span>
                      </td>
                      <td>
                        <div className={styles.actions}>
                          {(p.status === 'Pending' || p.status === 'Processing') && (
                            <button
                              type="button"
                              className={`${styles.btn} ${styles.btnPrimary}`}
                              disabled={busyId === p.id}
                              onClick={() =>
                                setReconcileModal({
                                  payment: p,
                                  notes: 'Verified against VNPay statement',
                                })
                              }
                            >
                              {t('admin.premium.reconcile')}
                            </button>
                          )}
                          {p.status === 'Succeeded' && (
                            <button
                              type="button"
                              className={`${styles.btn} ${styles.btnDanger}`}
                              disabled={busyId === p.id}
                              onClick={() =>
                                setRefundModal({
                                  payment: p,
                                  amount: String(p.amount),
                                  reason: '',
                                  err: '',
                                })
                              }
                            >
                              {t('admin.premium.refund')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <AdminPagination
                page={payPage}
                pageSize={PAGE_SIZE}
                total={payments.length}
                onPageChange={setPayPage}
              />
            </div>
          )}
        </>
      )}

      {/* Edit Price Dialog */}
      <AdminDialog
        open={Boolean(priceModal)}
        title={priceModal ? t('admin.premium.updatePriceTitle', { name: priceModal.plan.name }) : t('admin.premium.editPrice')}
        description={t('admin.premium.updatePriceDesc')}
        onClose={() => setPriceModal(null)}
      >
        {priceModal && (
          <form onSubmit={handleSavePrice}>
            <div className={styles.fieldGroup}>
              <label htmlFor="plan-price-input" className={styles.fieldLabel}>
                {t('admin.premium.priceVndLabel')}
              </label>
              <input
                id="plan-price-input"
                type="number"
                min={1000}
                step={500}
                className={styles.input}
                value={priceModal.value}
                onChange={(e) => setPriceModal({ ...priceModal, value: e.target.value, err: '' })}
                required
              />
              {priceModal.err && <p className={styles.fieldError}>{priceModal.err}</p>}
            </div>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setPriceModal(null)}>
                {t('admin.common.cancel')}
              </button>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={busyId === priceModal.plan.id}
              >
                {busyId === priceModal.plan.id ? t('admin.common.saving') : t('admin.premium.savePrice')}
              </button>
            </div>
          </form>
        )}
      </AdminDialog>

      {/* Suspend Subscription Dialog */}
      <AdminDialog
        open={Boolean(suspendModal)}
        title={t('admin.premium.suspendTitle')}
        description={
          suspendModal
            ? t('admin.premium.suspendDesc', { username: suspendModal.sub.username })
            : undefined
        }
        onClose={() => setSuspendModal(null)}
      >
        {suspendModal && (
          <form onSubmit={handleConfirmSuspend}>
            <div className={styles.fieldGroup}>
              <label htmlFor="suspend-reason-input" className={styles.fieldLabel}>
                {t('admin.premium.reasonLabel')}
              </label>
              <input
                id="suspend-reason-input"
                type="text"
                className={styles.input}
                placeholder={t('admin.premium.suspendPlaceholder')}
                value={suspendModal.reason}
                onChange={(e) => setSuspendModal({ ...suspendModal, reason: e.target.value })}
                required
              />
            </div>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setSuspendModal(null)}>
                {t('admin.common.cancel')}
              </button>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnDanger}`}
                disabled={busyId === suspendModal.sub.id}
              >
                {busyId === suspendModal.sub.id ? t('admin.premium.suspending') : t('admin.premium.suspendConfirm')}
              </button>
            </div>
          </form>
        )}
      </AdminDialog>

      {/* Reconcile Payment Dialog */}
      <AdminDialog
        open={Boolean(reconcileModal)}
        title={t('admin.premium.reconcileTitle')}
        description={
          reconcileModal
            ? t('admin.premium.reconcileDesc', {
                ref: reconcileModal.payment.referenceCode,
                amount: formatVnd(reconcileModal.payment.amount),
              })
            : undefined
        }
        onClose={() => setReconcileModal(null)}
      >
        {reconcileModal && (
          <form onSubmit={handleConfirmReconcile}>
            <div className={styles.fieldGroup}>
              <label htmlFor="reconcile-note-input" className={styles.fieldLabel}>
                {t('admin.premium.auditNoteLabel')}
              </label>
              <input
                id="reconcile-note-input"
                type="text"
                className={styles.input}
                value={reconcileModal.notes}
                onChange={(e) => setReconcileModal({ ...reconcileModal, notes: e.target.value })}
                required
              />
            </div>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setReconcileModal(null)}>
                {t('admin.common.cancel')}
              </button>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={busyId === reconcileModal.payment.id}
              >
                {busyId === reconcileModal.payment.id ? t('admin.premium.reconciling') : t('admin.premium.reconcileConfirm')}
              </button>
            </div>
          </form>
        )}
      </AdminDialog>

      {/* Refund Payment Dialog */}
      <AdminDialog
        open={Boolean(refundModal)}
        title={t('admin.premium.refundTitle')}
        description={
          refundModal
            ? t('admin.premium.refundDesc', { ref: refundModal.payment.referenceCode })
            : undefined
        }
        onClose={() => setRefundModal(null)}
      >
        {refundModal && (
          <form onSubmit={handleConfirmRefund}>
            <div className={styles.fieldGroup}>
              <label htmlFor="refund-amount-input" className={styles.fieldLabel}>
                {t('admin.premium.refundAmountLabel')}
              </label>
              <input
                id="refund-amount-input"
                type="number"
                min={1}
                max={Number(refundModal.payment.amount)}
                className={styles.input}
                value={refundModal.amount}
                onChange={(e) => setRefundModal({ ...refundModal, amount: e.target.value, err: '' })}
                required
              />
              {refundModal.err && <p className={styles.fieldError}>{refundModal.err}</p>}
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor="refund-reason-input" className={styles.fieldLabel}>
                {t('admin.premium.reasonLabel')}
              </label>
              <input
                id="refund-reason-input"
                type="text"
                className={styles.input}
                placeholder={t('admin.premium.refundPlaceholder')}
                value={refundModal.reason}
                onChange={(e) => setRefundModal({ ...refundModal, reason: e.target.value })}
                required
              />
            </div>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setRefundModal(null)}>
                {t('admin.common.cancel')}
              </button>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnDanger}`}
                disabled={busyId === refundModal.payment.id}
              >
                {busyId === refundModal.payment.id ? t('admin.premium.refunding') : t('admin.premium.refundConfirm')}
              </button>
            </div>
          </form>
        )}
      </AdminDialog>
    </div>
  );
};

export default AdminPremiumSection;
