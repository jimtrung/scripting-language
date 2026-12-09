import { useCallback, useEffect, useState } from 'react';
import {
  premiumApi,
  formatVnd,
  type SubscriptionPlan,
  type PaymentRecord,
  type StudentVerificationRecord,
} from '../../api/premium.api';
import styles from './AdminPage.module.css';

type SubTab = 'plans' | 'subscriptions' | 'payments' | 'students';

const AdminPremiumSection = () => {
  const [subTab, setSubTab] = useState<SubTab>('plans');
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<any[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [verifications, setVerifications] = useState<StudentVerificationRecord[]>([]);

  const [subSearch, setSubSearch] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState('');
  const [payProviderFilter, setPayProviderFilter] = useState('');
  const [studentStatusFilter, setStudentStatusFilter] = useState('Pending');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [plansData, subsData, paymentsData, studentsData] = await Promise.all([
        premiumApi.adminGetPlans().catch(() => []),
        premiumApi.adminGetSubscriptions({ search: subSearch || undefined }).catch(() => []),
        premiumApi
          .adminGetPayments({
            status: payStatusFilter || undefined,
            provider: payProviderFilter || undefined,
          })
          .catch(() => []),
        premiumApi.adminGetStudentVerifications(studentStatusFilter).catch(() => []),
      ]);
      setPlans(plansData);
      setSubscriptions(subsData);
      setPayments(paymentsData);
      setVerifications(studentsData);
    } finally {
      setLoading(false);
    }
  }, [subSearch, payStatusFilter, payProviderFilter, studentStatusFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleTogglePlanActive = async (plan: SubscriptionPlan) => {
    setBusyId(plan.id);
    setMessage(null);
    try {
      await premiumApi.adminUpdatePlan(plan.id, { isActive: !plan.isActive });
      setMessage(`Updated plan "${plan.name}".`);
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to update plan.');
    } finally {
      setBusyId(null);
    }
  };

  const handleEditPlanPrice = async (plan: SubscriptionPlan) => {
    const monthlyInput = window.prompt(`Monthly price (VND) for ${plan.name}:`, String(plan.monthlyPrice));
    if (monthlyInput === null) return;
    const annualInput = window.prompt(`Annual price (VND) for ${plan.name}:`, String(plan.annualPrice));
    if (annualInput === null) return;
    const monthlyPrice = Number(monthlyInput);
    const annualPrice = Number(annualInput);
    if (!Number.isFinite(monthlyPrice) || !Number.isFinite(annualPrice) || monthlyPrice < 0 || annualPrice < 0) {
      setMessage('Invalid price entered.');
      return;
    }
    setBusyId(plan.id);
    try {
      await premiumApi.adminUpdatePlan(plan.id, { monthlyPrice, annualPrice });
      setMessage(`Updated pricing for "${plan.name}".`);
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to update plan pricing.');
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
      `Confirm bank transfer received for ${payment.referenceCode} (${formatVnd(payment.amount)})? Optional reconciliation note:`,
      'Verified against bank statement',
    );
    if (notes === null) return;
    setBusyId(payment.id);
    try {
      await premiumApi.adminReconcilePayment(payment.id, notes);
      setMessage(`Payment ${payment.referenceCode} reconciled and subscription activated.`);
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

  const handleApproveStudent = async (id: string) => {
    setBusyId(id);
    try {
      await premiumApi.adminApproveStudentVerification(id, 'Approved by admin');
      setMessage('Student verification approved.');
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to approve verification.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectStudent = async (id: string) => {
    const reason = window.prompt('Rejection reason:', 'Document unclear or expired');
    if (!reason) return;
    setBusyId(id);
    try {
      await premiumApi.adminRejectStudentVerification(id, reason);
      setMessage('Student verification rejected.');
      await loadAll();
    } catch (err: any) {
      setMessage(err?.response?.data?.message || 'Failed to reject verification.');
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
              ['plans', 'Plans'],
              ['subscriptions', 'Subscriptions'],
              ['payments', 'Payments'],
              ['students', 'Student Verifications'],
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
            background: 'rgba(216, 255, 79, 0.1)',
            border: '1px solid rgba(216, 255, 79, 0.35)',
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
              <th>Code</th>
              <th>Name</th>
              <th>Monthly</th>
              <th>Annual</th>
              <th>Max Family</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id}>
                <td>{p.code}</td>
                <td>{p.name}</td>
                <td>{formatVnd(p.monthlyPrice)}</td>
                <td>{formatVnd(p.annualPrice)}</td>
                <td>{p.maxFamilyMembers}</td>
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
                <th>Plan</th>
                <th>Status</th>
                <th>Billing</th>
                <th>Expires</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {subscriptions.map((s) => (
                <tr key={s.id}>
                  <td>{s.username} ({s.email})</td>
                  <td>{s.planName}</td>
                  <td>{s.status}</td>
                  <td>{s.billingInterval}</td>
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
      ) : subTab === 'payments' ? (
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
              <option value="momo">MoMo</option>
              <option value="bank_transfer">VietQR</option>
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
                    {p.provider === 'bank_transfer' &&
                      (p.status === 'Pending' || p.status === 'Processing') && (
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
      ) : (
        <>
          <div style={{ marginBottom: 12 }}>
            <select
              className={styles.searchBox}
              style={{ width: 'auto' }}
              value={studentStatusFilter}
              onChange={(e) => setStudentStatusFilter(e.target.value)}
            >
              <option value="Pending">Pending</option>
              <option value="Verified">Verified</option>
              <option value="Rejected">Rejected</option>
              <option value="all">All</option>
            </select>
          </div>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>User</th>
                <th>School</th>
                <th>Student ID</th>
                <th>Status</th>
                <th>Document</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {verifications.map((v) => (
                <tr key={v.id}>
                  <td>{v.username || v.userId}</td>
                  <td>{v.schoolName}</td>
                  <td>{v.studentIdNumber || '—'}</td>
                  <td>{v.status}</td>
                  <td>
                    {v.documentUrl ? (
                      <a href={v.documentUrl} target="_blank" rel="noopener noreferrer">
                        View Document
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td style={{ display: 'flex', gap: 8 }}>
                    {v.status === 'Pending' && (
                      <>
                        <button
                          type="button"
                          className={styles.searchBox}
                          style={{ width: 'auto', cursor: 'pointer' }}
                          disabled={busyId === v.id}
                          onClick={() => handleApproveStudent(v.id)}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className={styles.searchBox}
                          style={{ width: 'auto', cursor: 'pointer' }}
                          disabled={busyId === v.id}
                          onClick={() => handleRejectStudent(v.id)}
                        >
                          Reject
                        </button>
                      </>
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
