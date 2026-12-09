import { useCallback, useEffect, useState } from 'react';
import {
  premiumApi,
  formatVnd,
  type PremiumBillingPlan,
  type PaymentRecord,
} from '../../api/premium.api';
import styles from './AdminPage.module.css';

type SubTab = 'plans' | 'subscriptions' | 'payments';

const AdminPremiumSection = () => {
  const [subTab, setSubTab] = useState<SubTab>('plans');
  const [plans, setPlans] = useState<PremiumBillingPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<any[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);

  const [subSearch, setSubSearch] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState('');
  const [payProviderFilter, setPayProviderFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [plansData, subsData, paymentsData] = await Promise.all([
        premiumApi.adminGetPlans().catch(() => []),
        premiumApi.adminGetSubscriptions({ search: subSearch || undefined }).catch(() => []),
        premiumApi
          .adminGetPayments({
            status: payStatusFilter || undefined,
            provider: payProviderFilter || undefined,
          })
          .catch(() => []),
      ]);
      setPlans(plansData);
      setSubscriptions(subsData);
      setPayments(paymentsData);
    } finally {
      setLoading(false);
    }
  }, [subSearch, payStatusFilter, payProviderFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleTogglePlanActive = async (plan: PremiumBillingPlan) => {
    setBusyId(plan.id);
    setMessage(null);
    try {
      await premiumApi.adminUpdatePlan(plan.id, { isActive: !plan.isActive });
      setMessage(`Updated "${plan.name}".`);
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to update billing option.');
    } finally {
      setBusyId(null);
    }
  };

  const handleEditPlanPrice = async (plan: PremiumBillingPlan) => {
    const input = window.prompt(`New price (VND) for ${plan.name}:`, String(plan.price));
    if (input === null) return;
    const price = Number(input);
    if (!Number.isFinite(price) || price <= 0) {
      setMessage('Price must be a positive number.');
      return;
    }
    setBusyId(plan.id);
    try {
      await premiumApi.adminUpdatePlan(plan.id, { price });
      setMessage(`Updated price for "${plan.name}" to ${formatVnd(price)}.`);
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to update price.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSuspendSub = async (id: string) => {
    const reason = window.prompt('Reason for suspending this subscription:', 'Administrative action');
    if (reason === null) return;
    setBusyId(id);
    try {
      await premiumApi.adminSuspendSubscription(id, reason);
      setMessage('Subscription suspended.');
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to suspend subscription.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReactivateSub = async (id: string) => {
    setBusyId(id);
    try {
      await premiumApi.adminReactivateSubscription(id);
      setMessage('Subscription reactivated.');
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to reactivate subscription.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReconcile = async (payment: PaymentRecord) => {
    const notes = window.prompt(
      `Confirm payment received for ${payment.referenceCode} (${formatVnd(payment.amount)})? Optional note:`,
      'Verified against statement',
    );
    if (notes === null) return;
    setBusyId(payment.id);
    try {
      await premiumApi.adminReconcilePayment(payment.id, notes);
      setMessage(`Payment ${payment.referenceCode} reconciled and Premium activated.`);
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to reconcile payment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRefund = async (payment: PaymentRecord) => {
    const reason = window.prompt(`Refund reason for ${payment.referenceCode}:`, 'Customer refund request');
    if (reason === null) return;
    setBusyId(payment.id);
    try {
      await premiumApi.adminRefundPayment(payment.id, Number(payment.amount), reason);
      setMessage(`Refund recorded for ${payment.referenceCode}.`);
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to process refund.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={styles.management}>
      <header className={styles.viewHeader}>
        <h2 className={styles.viewTitle}>Premium & Payments Management</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(
            [
              ['plans', 'Premium Pricing'],
              ['subscriptions', 'Subscriptions'],
              ['payments', 'Payments'],
            ] as [SubTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`${styles.navItem} ${subTab === key ? styles.active : ''}`}
              style={{ width: 'auto', padding: '6px 12px' }}
              onClick={() => setSubTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {message && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            marginBottom: 14,
            background: 'var(--accent-muted)',
            border: '1px solid var(--border-accent)',
            fontSize: 13,
          }}
        >
          {message}
        </div>
      )}

      {loading ? (
        <p>Loading Premium data...</p>
      ) : subTab === 'plans' ? (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Billing Option</th>
              <th>Interval</th>
              <th>Duration</th>
              <th>Price</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.billingInterval}</td>
                <td>{p.durationMonths} {p.durationMonths === 1 ? 'month' : 'months'}</td>
                <td>{formatVnd(p.price)}</td>
                <td>{p.isActive ? 'Active' : 'Inactive'}</td>
                <td style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={styles.searchBox}
                    style={{ width: 'auto', cursor: 'pointer' }}
                    disabled={busyId === p.id}
                    onClick={() => handleEditPlanPrice(p)}
                  >
                    Edit Price
                  </button>
                  <button
                    type="button"
                    className={styles.searchBox}
                    style={{ width: 'auto', cursor: 'pointer' }}
                    disabled={busyId === p.id}
                    onClick={() => handleTogglePlanActive(p)}
                  >
                    {p.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : subTab === 'subscriptions' ? (
        <>
          <div style={{ marginBottom: 12 }}>
            <input
              type="text"
              className={styles.searchBox}
              placeholder="Search user by username or email..."
              value={subSearch}
              onChange={(e) => setSubSearch(e.target.value)}
            />
          </div>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>User</th>
                <th>Billing</th>
                <th>Status</th>
                <th>Expires</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {subscriptions.map((s) => (
                <tr key={s.id}>
                  <td>{s.username} ({s.email})</td>
                  <td>Premium ({s.billingInterval === 'yearly' ? 'Yearly' : 'Monthly'})</td>
                  <td>{s.status}</td>
                  <td>{s.endDate ? new Date(s.endDate).toLocaleDateString() : '—'}</td>
                  <td>
                    {s.status === 'Suspended' ? (
                      <button
                        type="button"
                        className={styles.searchBox}
                        style={{ width: 'auto', cursor: 'pointer' }}
                        disabled={busyId === s.id}
                        onClick={() => handleReactivateSub(s.id)}
                      >
                        Reactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.searchBox}
                        style={{ width: 'auto', cursor: 'pointer' }}
                        disabled={busyId === s.id}
                        onClick={() => handleSuspendSub(s.id)}
                      >
                        Suspend
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
            <select
              className={styles.searchBox}
              style={{ width: 'auto' }}
              value={payStatusFilter}
              onChange={(e) => setPayStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Succeeded">Succeeded</option>
              <option value="Failed">Failed</option>
              <option value="Expired">Expired</option>
              <option value="Refunded">Refunded</option>
            </select>
            <select
              className={styles.searchBox}
              style={{ width: 'auto' }}
              value={payProviderFilter}
              onChange={(e) => setPayProviderFilter(e.target.value)}
            >
              <option value="">All Providers</option>
              <option value="vnpay">VNPay QR</option>
              <option value="bank_transfer">VietQR</option>
              <option value="momo">MoMo</option>
            </select>
          </div>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Reference</th>
                <th>User</th>
                <th>Provider</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{p.referenceCode}</td>
                  <td>{p.username || p.userId}</td>
                  <td>{p.provider}</td>
                  <td>{formatVnd(p.amount)}</td>
                  <td>{p.status}</td>
                  <td style={{ display: 'flex', gap: 8 }}>
                    {(p.status === 'Pending' || p.status === 'Processing') && (
                      <button
                        type="button"
                        className={styles.searchBox}
                        style={{ width: 'auto', cursor: 'pointer' }}
                        disabled={busyId === p.id}
                        onClick={() => handleReconcile(p)}
                      >
                        Reconcile
                      </button>
                    )}
                    {p.status === 'Succeeded' && (
                      <button
                        type="button"
                        className={styles.searchBox}
                        style={{ width: 'auto', cursor: 'pointer' }}
                        disabled={busyId === p.id}
                        onClick={() => handleRefund(p)}
                      >
                        Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
};

export default AdminPremiumSection;
