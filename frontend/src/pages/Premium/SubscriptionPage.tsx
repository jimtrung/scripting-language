import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  premiumApi,
  formatVnd,
  type MySubscriptionResponse,
  type PaymentRecord,
  type FamilyDetails,
  type StudentVerificationRecord,
} from '../../api/premium.api';
import styles from './SubscriptionPage.module.css';

type TabKey = 'overview' | 'payments' | 'family' | 'student';

function statusBadgeClass(status?: string | null): string {
  const s = (status || '').toLowerCase();
  if (s === 'active' || s === 'succeeded' || s === 'verified') return styles.badgeActive;
  if (s === 'pending' || s === 'processing' || s === 'cancelled') return styles.badgeWarn;
  if (s === 'failed' || s === 'expired' || s === 'rejected' || s === 'suspended') return styles.badgeDanger;
  return styles.badgeNeutral;
}

const SubscriptionPage = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as TabKey) || (searchParams.get('inviteToken') ? 'family' : 'overview');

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

  const [family, setFamily] = useState<FamilyDetails | null>(null);
  const [familyNameInput, setFamilyNameInput] = useState('My Family');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteTokenInput, setInviteTokenInput] = useState(searchParams.get('inviteToken') || '');

  const [studentData, setStudentData] = useState<{
    latest: StudentVerificationRecord | null;
    history: StudentVerificationRecord[];
  }>({ latest: null, history: [] });
  const [schoolName, setSchoolName] = useState('');
  const [studentIdNumber, setStudentIdNumber] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [studentFile, setStudentFile] = useState<File | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadCore = useCallback(async () => {
    try {
      setLoading(true);
      const [subRes, historyRes, familyRes, studentRes] = await Promise.all([
        premiumApi.getMySubscription(),
        premiumApi.getSubscriptionHistory().catch(() => []),
        premiumApi.getMyFamily().catch(() => ({ family: null, members: [], invitations: [] })),
        premiumApi.getMyStudentVerification().catch(() => ({ latest: null, history: [] })),
      ]);
      setMySub(subRes);
      setSubHistory(historyRes);
      setFamily(familyRes);
      setStudentData(studentRes);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.response?.data?.message || 'Failed to load subscription details.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPayments = useCallback(async () => {
    try {
      const res = await premiumApi.getPaymentHistory({
        status: paymentStatusFilter || undefined,
        provider: paymentProviderFilter || undefined,
        page: paymentPage,
        limit: 10,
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
    if (!window.confirm('Cancel your subscription? You will keep Premium access until the end of your paid period.')) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.cancel('User requested cancellation');
      setFeedback({ type: 'success', text: 'Subscription cancelled. Access remains active until period end.' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to cancel subscription.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReactivate = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.reactivate();
      setFeedback({ type: 'success', text: 'Subscription reactivated.' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to reactivate subscription.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDowngrade = async (targetPlanCode: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await premiumApi.downgrade(targetPlanCode);
      setFeedback({ type: 'success', text: res.message || 'Downgrade scheduled.' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to schedule downgrade.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.createFamily(familyNameInput);
      setFeedback({ type: 'success', text: 'Family group created.' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Unable to create family group.' });
    } finally {
      setBusy(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const inv = await premiumApi.inviteFamilyMember(inviteEmail.trim());
      setInviteEmail('');
      setFeedback({
        type: 'success',
        text: `Invitation created for ${inv.inviteeEmail}. Token: ${inv.token}`,
      });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Unable to send invitation.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteTokenInput.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.acceptFamilyInvitation(inviteTokenInput.trim());
      setInviteTokenInput('');
      setFeedback({ type: 'success', text: 'You have joined the Family group and unlocked Premium!' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Unable to accept invitation.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!window.confirm('Remove this member from your family group?')) return;
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.removeFamilyMember(userId);
      setFeedback({ type: 'success', text: 'Member removed from family group.' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to remove member.' });
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveFamily = async () => {
    if (!window.confirm('Leave this family group? You will lose shared Premium access.')) return;
    setBusy(true);
    setFeedback(null);
    try {
      await premiumApi.leaveFamily();
      setFeedback({ type: 'success', text: 'You have left the family group.' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to leave family group.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schoolName.trim() || !studentFile) {
      setFeedback({ type: 'error', text: 'Please enter your school name and attach a verification document.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.append('schoolName', schoolName.trim());
      if (studentIdNumber.trim()) fd.append('studentIdNumber', studentIdNumber.trim());
      if (studentEmail.trim()) fd.append('studentEmail', studentEmail.trim());
      fd.append('document', studentFile);
      await premiumApi.submitStudentVerification(fd);
      setSchoolName('');
      setStudentIdNumber('');
      setStudentEmail('');
      setStudentFile(null);
      setFeedback({ type: 'success', text: 'Student verification submitted for administrator review.' });
      await loadCore();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.response?.data?.message || 'Failed to submit student verification.' });
    } finally {
      setBusy(false);
    }
  };

  const sub = mySub?.subscription;
  const ent = mySub?.entitlements;
  const totalPages = Math.max(1, Math.ceil(paymentsTotal / 10));

  if (loading) {
    return (
      <div className={styles.page}>
        <p className={styles.emptyText}>Loading subscription dashboard...</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>Subscription & Membership</h1>
          <p className={styles.subtitle}>
            Manage your plan, payments, family sharing, and student eligibility.
          </p>
        </div>
        <Link to="/premium" className={styles.primaryBtn}>
          {ent?.isPremium ? 'Compare Plans' : 'Upgrade to Premium'}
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
        {(
          [
            ['overview', 'Overview'],
            ['payments', 'Payment History'],
            ['family', 'Family Group'],
            ['student', 'Student Verification'],
          ] as [TabKey, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`${styles.tabBtn} ${tab === key ? styles.tabBtnActive : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>
              <span>Current Membership</span>
              <span className={`${styles.badge} ${statusBadgeClass(ent?.status || 'Free')}`}>
                {ent?.isPremium ? ent.status : 'Free'}
              </span>
            </h2>

            <div className={styles.metaGrid}>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Plan</span>
                <span className={styles.metaValue}>{ent?.planName || 'Free'}</span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Billing Period</span>
                <span className={styles.metaValue}>{sub?.billingInterval || '—'}</span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Amount Paid</span>
                <span className={styles.metaValue}>{sub ? formatVnd(sub.amountPaid) : '0 ₫'}</span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Start Date</span>
                <span className={styles.metaValue}>
                  {sub?.startDate ? new Date(sub.startDate).toLocaleDateString() : '—'}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Expires At</span>
                <span className={styles.metaValue}>
                  {ent?.expiresAt ? new Date(ent.expiresAt).toLocaleDateString() : '—'}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Next Billing / Renewal</span>
                <span className={styles.metaValue}>
                  {sub?.nextBillingDate
                    ? new Date(sub.nextBillingDate).toLocaleDateString()
                    : sub?.status === 'Cancelled'
                    ? 'Cancelled (ends at period end)'
                    : '—'}
                </span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Payment Provider</span>
                <span className={styles.metaValue}>{sub?.paymentProvider || '—'}</span>
              </div>
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Entitlement Source</span>
                <span className={styles.metaValue}>{ent?.source || 'free'}</span>
              </div>
            </div>

            {ent?.features && ent.features.length > 0 && (
              <div className={styles.featureChips}>
                {ent.features.map((code) => (
                  <span key={code} className={styles.chip}>
                    {code.replace(/_/g, ' ')}
                  </span>
                ))}
              </div>
            )}

            <div className={styles.actions}>
              {!ent?.isPremium && (
                <Link to="/premium" className={styles.primaryBtn}>
                  Subscribe to Premium
                </Link>
              )}
              {sub && sub.status === 'Active' && (
                <>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => navigate(`/premium/checkout?plan=${sub.planCode}&interval=${sub.billingInterval}&mode=renew`)}
                  >
                    Renew / Extend
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => navigate('/premium/checkout?plan=family&interval=monthly&mode=upgrade')}
                  >
                    Upgrade Plan
                  </button>
                  {sub.planType !== 'free' && (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => handleDowngrade('free')}
                      disabled={busy}
                    >
                      Downgrade to Free at Period End
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={handleCancel}
                    disabled={busy}
                  >
                    Cancel Subscription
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
                  Reactivate Subscription
                </button>
              )}
              <button type="button" className={styles.secondaryBtn} onClick={() => setTab('payments')}>
                View Payment History
              </button>
            </div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Subscription History</h2>
            {subHistory.length === 0 ? (
              <p className={styles.emptyText}>No subscription events recorded yet.</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Action</th>
                      <th>Plan</th>
                      <th>Status</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subHistory.map((row) => (
                      <tr key={row.id}>
                        <td>{new Date(row.createdAt).toLocaleString()}</td>
                        <td>{row.action}</td>
                        <td>{row.newPlanName || row.previousPlanName || '—'}</td>
                        <td>
                          <span className={`${styles.badge} ${statusBadgeClass(row.newStatus)}`}>
                            {row.newStatus || '—'}
                          </span>
                        </td>
                        <td>{row.reason || '—'}</td>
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
          <h2 className={styles.cardTitle}>Payment Transactions</h2>

          <div className={styles.filterBar}>
            <select
              className={styles.select}
              value={paymentStatusFilter}
              onChange={(e) => {
                setPaymentPage(1);
                setPaymentStatusFilter(e.target.value);
              }}
            >
              <option value="">All Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Succeeded">Succeeded</option>
              <option value="Failed">Failed</option>
              <option value="Expired">Expired</option>
              <option value="Cancelled">Cancelled</option>
              <option value="Refunded">Refunded</option>
            </select>

            <select
              className={styles.select}
              value={paymentProviderFilter}
              onChange={(e) => {
                setPaymentPage(1);
                setPaymentProviderFilter(e.target.value);
              }}
            >
              <option value="">All Providers</option>
              <option value="momo">MoMo</option>
              <option value="bank_transfer">VietQR / Bank Transfer</option>
            </select>

            <select
              className={styles.select}
              value={paymentSort}
              onChange={(e) => setPaymentSort(e.target.value as any)}
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="amount_desc">Highest Amount</option>
            </select>
          </div>

          {sortedPayments.length === 0 ? (
            <p className={styles.emptyText}>No payments found.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Date</th>
                    <th>Plan</th>
                    <th>Provider</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedPayments.map((p) => (
                    <tr key={p.id}>
                      <td>{p.referenceCode}</td>
                      <td>{new Date(p.createdAt).toLocaleString()}</td>
                      <td>{p.planName || p.planCode || '—'} ({p.billingInterval})</td>
                      <td>{p.provider === 'momo' ? 'MoMo' : 'VietQR'}</td>
                      <td>{formatVnd(p.amount)}</td>
                      <td>
                        <span className={`${styles.badge} ${statusBadgeClass(p.status)}`}>
                          {p.status}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => setSelectedPayment(p)}
                        >
                          Details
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
              Previous
            </button>
            <span>
              Page {paymentPage} of {totalPages}
            </span>
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={paymentPage >= totalPages}
              onClick={() => setPaymentPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>

          {selectedPayment && (
            <div className={styles.card} style={{ marginTop: 16, marginBottom: 0 }}>
              <h3 className={styles.cardTitle}>
                <span>Receipt: {selectedPayment.referenceCode}</span>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setSelectedPayment(null)}
                >
                  Close
                </button>
              </h3>
              <div className={styles.metaGrid}>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>Transaction ID</span>
                  <span className={styles.metaValue}>{selectedPayment.providerTransactionId || selectedPayment.id}</span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>Amount</span>
                  <span className={styles.metaValue}>{formatVnd(selectedPayment.amount)}</span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>Paid At</span>
                  <span className={styles.metaValue}>
                    {selectedPayment.paidAt ? new Date(selectedPayment.paidAt).toLocaleString() : '—'}
                  </span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>Status</span>
                  <span className={styles.metaValue}>{selectedPayment.status}</span>
                </div>
              </div>
              {selectedPayment.status === 'Pending' && (
                <Link
                  to={`/premium/checkout?plan=${selectedPayment.planCode || 'individual'}&interval=${selectedPayment.billingInterval}&paymentId=${selectedPayment.id}`}
                  className={styles.primaryBtn}
                >
                  Continue Pending Payment
                </Link>
              )}
            </div>
          )}
        </section>
      )}

      {tab === 'family' && (
        <>
          {family?.family ? (
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>
                <span>{family.family.name}</span>
                <span className={`${styles.badge} ${styles.badgeActive}`}>
                  {family.members.length} / {family.family.maxMembers} Members
                </span>
              </h2>

              <div className={styles.tableWrap} style={{ marginBottom: 16 }}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Joined</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {family.members.map((m) => (
                      <tr key={m.id}>
                        <td>{m.username}</td>
                        <td>{m.email}</td>
                        <td>{m.role}</td>
                        <td>{new Date(m.joinedAt).toLocaleDateString()}</td>
                        <td>
                          {family.family?.myRole === 'owner' && m.role !== 'owner' && (
                            <button
                              type="button"
                              className={styles.dangerBtn}
                              onClick={() => handleRemoveMember(m.userId)}
                              disabled={busy}
                            >
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {family.family.myRole === 'owner' ? (
                <>
                  <form onSubmit={handleInviteMember} className={styles.filterBar}>
                    <input
                      type="email"
                      className={styles.input}
                      placeholder="Member email address"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      required
                    />
                    <button type="submit" className={styles.primaryBtn} disabled={busy}>
                      Invite Member
                    </button>
                  </form>

                  {family.invitations.length > 0 && (
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <thead>
                          <tr>
                            <th>Invited Email</th>
                            <th>Status</th>
                            <th>Token</th>
                            <th>Expires</th>
                          </tr>
                        </thead>
                        <tbody>
                          {family.invitations.map((inv) => (
                            <tr key={inv.id}>
                              <td>{inv.inviteeEmail}</td>
                              <td>
                                <span className={`${styles.badge} ${statusBadgeClass(inv.status)}`}>
                                  {inv.status}
                                </span>
                              </td>
                              <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{inv.token}</td>
                              <td>{new Date(inv.expiresAt).toLocaleDateString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className={styles.dangerBtn}
                  onClick={handleLeaveFamily}
                  disabled={busy}
                >
                  Leave Family Group
                </button>
              )}
            </section>
          ) : (
            <div className={styles.formGrid}>
              <section className={styles.card}>
                <h2 className={styles.cardTitle}>Create a Family Group</h2>
                <p className={styles.emptyText} style={{ marginBottom: 12 }}>
                  Requires an active Premium Family subscription.
                </p>
                <form onSubmit={handleCreateFamily} className={styles.filterBar}>
                  <input
                    type="text"
                    className={styles.input}
                    value={familyNameInput}
                    onChange={(e) => setFamilyNameInput(e.target.value)}
                    placeholder="Family group name"
                  />
                  <button type="submit" className={styles.primaryBtn} disabled={busy}>
                    Create Family
                  </button>
                </form>
              </section>

              <section className={styles.card}>
                <h2 className={styles.cardTitle}>Join a Family Group</h2>
                <p className={styles.emptyText} style={{ marginBottom: 12 }}>
                  Paste the invitation token sent by your family owner.
                </p>
                <form onSubmit={handleAcceptInvitation} className={styles.filterBar}>
                  <input
                    type="text"
                    className={styles.input}
                    value={inviteTokenInput}
                    onChange={(e) => setInviteTokenInput(e.target.value)}
                    placeholder="Invitation token"
                    required
                  />
                  <button type="submit" className={styles.primaryBtn} disabled={busy}>
                    Accept Invitation
                  </button>
                </form>
              </section>
            </div>
          )}
        </>
      )}

      {tab === 'student' && (
        <>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>
              <span>Student Verification Status</span>
              {studentData.latest && (
                <span className={`${styles.badge} ${statusBadgeClass(studentData.latest.status)}`}>
                  {studentData.latest.status}
                </span>
              )}
            </h2>

            {studentData.latest ? (
              <div className={styles.metaGrid}>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>Institution</span>
                  <span className={styles.metaValue}>{studentData.latest.schoolName}</span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>Submitted</span>
                  <span className={styles.metaValue}>
                    {new Date(studentData.latest.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <div className={styles.metaItem}>
                  <span className={styles.metaLabel}>Valid Until</span>
                  <span className={styles.metaValue}>
                    {studentData.latest.verifiedUntil
                      ? new Date(studentData.latest.verifiedUntil).toLocaleDateString()
                      : '—'}
                  </span>
                </div>
                {studentData.latest.rejectionReason && (
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Rejection Reason</span>
                    <span className={styles.metaValue}>{studentData.latest.rejectionReason}</span>
                  </div>
                )}
              </div>
            ) : (
              <p className={styles.emptyText} style={{ marginBottom: 14 }}>
                You have not submitted a student verification application yet.
              </p>
            )}

            {(!studentData.latest ||
              studentData.latest.status === 'Rejected' ||
              studentData.latest.status === 'Expired') && (
              <form onSubmit={handleSubmitStudent}>
                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label htmlFor="schoolName">University / College Name *</label>
                    <input
                      id="schoolName"
                      type="text"
                      className={styles.input}
                      value={schoolName}
                      onChange={(e) => setSchoolName(e.target.value)}
                      required
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="studentIdNumber">Student ID Number</label>
                    <input
                      id="studentIdNumber"
                      type="text"
                      className={styles.input}
                      value={studentIdNumber}
                      onChange={(e) => setStudentIdNumber(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="studentEmail">Academic Email (.edu)</label>
                    <input
                      id="studentEmail"
                      type="email"
                      className={styles.input}
                      value={studentEmail}
                      onChange={(e) => setStudentEmail(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="studentDoc">Student ID / Enrollment Proof (JPG, PNG, WebP, PDF) *</label>
                    <input
                      id="studentDoc"
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.pdf"
                      className={styles.input}
                      onChange={(e) => setStudentFile(e.target.files?.[0] || null)}
                      required
                    />
                  </div>
                </div>
                <button type="submit" className={styles.primaryBtn} disabled={busy}>
                  {busy ? 'Submitting...' : 'Submit Verification Application'}
                </button>
              </form>
            )}
          </section>

          {studentData.history.length > 0 && (
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>Submission History</h2>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>School</th>
                      <th>Submitted</th>
                      <th>Status</th>
                      <th>Valid Until</th>
                    </tr>
                  </thead>
                  <tbody>
                    {studentData.history.map((item) => (
                      <tr key={item.id}>
                        <td>{item.schoolName}</td>
                        <td>{new Date(item.createdAt).toLocaleDateString()}</td>
                        <td>
                          <span className={`${styles.badge} ${statusBadgeClass(item.status)}`}>
                            {item.status}
                          </span>
                        </td>
                        <td>
                          {item.verifiedUntil
                            ? new Date(item.verifiedUntil).toLocaleDateString()
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default SubscriptionPage;
