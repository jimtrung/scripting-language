import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icons/Icons';
import { adminApi, type DashboardStats } from '../../api/admin.api';
import { premiumApi, formatVnd, type PaymentRecord } from '../../api/premium.api';
import { AdminLoadingSkeleton, AdminEmptyState, AdminErrorState } from './components/AdminState';
import styles from './AdminLayout.module.css';

const AdminDashboardPage = () => {
  const { t } = useTranslation();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentUsers, setRecentUsers] = useState<any[]>([]);
  const [recentPayments, setRecentPayments] = useState<PaymentRecord[]>([]);
  const [activePremiumCount, setActivePremiumCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [statsData, usersData, paymentsData, activeSubs] = await Promise.all([
        adminApi.getStats(),
        adminApi.getUsers().catch(() => []),
        premiumApi.adminGetPayments().catch(() => []),
        premiumApi.adminGetSubscriptions({ status: 'Active' }).catch(() => []),
      ]);
      setStats(statsData);
      setRecentUsers(usersData.slice(0, 5));
      setRecentPayments(paymentsData.slice(0, 5));
      setActivePremiumCount(activeSubs.length);
    } catch (err: any) {
      setError(err?.response?.data?.message || t('admin.dashboard.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const chartSeries = useMemo(() => stats?.monthlyRevenue || [], [stats]);
  const maxBar = useMemo(() => {
    const vals = chartSeries.map((m) => Number(m.amount || 0));
    return Math.max(...vals, 1);
  }, [chartSeries]);

  const paymentBadgeClass = (status: string) => {
    const s = status.toLowerCase();
    if (s === 'succeeded') return styles.badgeAccent;
    if (s === 'pending' || s === 'processing') return styles.badgeWarn;
    if (s === 'failed' || s === 'expired' || s === 'cancelled') return styles.badgeDanger;
    return '';
  };

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageOverline}>{t('admin.dashboard.overline')}</span>
          <h2 className={styles.pageTitle}>{t('common.dashboard')}</h2>
          <p className={styles.pageSub}>{t('admin.dashboard.subtitle')}</p>
        </div>
        <div className={styles.toolbar}>
          <button type="button" className={styles.btn} onClick={load} disabled={loading}>
            {t('admin.common.refresh')}
          </button>
          <Link to="/admin/premium" className={`${styles.btn} ${styles.btnPrimary}`}>
            {t('admin.nav.premium')}
          </Link>
        </div>
      </header>

      {error && <AdminErrorState message={error} onRetry={load} />}

      {loading ? (
        <AdminLoadingSkeleton rows={6} />
      ) : (
        <>
          <section className={styles.statsGrid} aria-label="Key platform metrics">
            <article className={styles.statCard}>
              <div>
                <span className={styles.statLabel}>{t('common.totalUsers')}</span>
                <span className={styles.statValue}>{(stats?.totalUsers ?? 0).toLocaleString()}</span>
                {stats?.userGrowth !== undefined && (
                  <span className={styles.statHint}>+{stats.userGrowth}% {t('common.growth')}</span>
                )}
              </div>
              <span className={styles.statIcon} aria-hidden="true">
                <Icon name="Users" size={18} />
              </span>
            </article>

            <article className={styles.statCard}>
              <div>
                <span className={styles.statLabel}>{t('admin.dashboard.activePremium')}</span>
                <span className={styles.statValue}>{activePremiumCount.toLocaleString()}</span>
                <span className={styles.statHint}>{t('admin.dashboard.verifiedMemberships')}</span>
              </div>
              <span className={styles.statIcon} aria-hidden="true">
                <Icon name="Headphones" size={18} />
              </span>
            </article>

            <article className={styles.statCard}>
              <div>
                <span className={styles.statLabel}>{t('common.totalArtists')}</span>
                <span className={styles.statValue}>{(stats?.totalArtists ?? 0).toLocaleString()}</span>
                <span className={styles.statHint}>{t('admin.dashboard.registeredCreators')}</span>
              </div>
              <span className={styles.statIcon} aria-hidden="true">
                <Icon name="Mic" size={18} />
              </span>
            </article>

            <article className={styles.statCard}>
              <div>
                <span className={styles.statLabel}>{t('common.totalTracks')}</span>
                <span className={styles.statValue}>{(stats?.totalTracks ?? 0).toLocaleString()}</span>
                <span className={styles.statHint}>{t('admin.dashboard.hostedTracks')}</span>
              </div>
              <span className={styles.statIcon} aria-hidden="true">
                <Icon name="Music" size={18} />
              </span>
            </article>

            <article className={styles.statCard}>
              <div>
                <span className={styles.statLabel}>{t('common.revenue')}</span>
                <span className={styles.statValue}>{formatVnd(stats?.totalRevenue ?? 0)}</span>
                <span className={styles.statHint}>VND</span>
              </div>
              <span className={styles.statIcon} aria-hidden="true">
                <Icon name="Check" size={18} />
              </span>
            </article>
          </section>

          <section className={styles.card} aria-label={t('admin.dashboard.activityTrend')}>
            <div className={styles.cardHeader}>
              <div>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.activityTrend')}</h3>
                <p className={styles.pageSub} style={{ marginTop: 2 }}>
                  {t('admin.dashboard.activityTrendDesc')}
                </p>
              </div>
              <Link to="/admin/premium" className={styles.btn}>
                {t('admin.dashboard.viewTransactions')}
              </Link>
            </div>

            {chartSeries.length === 0 ? (
              <AdminEmptyState
                title={t('admin.dashboard.emptyActivityTitle')}
                description={t('admin.dashboard.emptyActivityDesc')}
              />
            ) : (
              <div className={styles.barChart} role="img" aria-label="6-month platform activity bar chart">
                {chartSeries.map((item) => {
                  const amount = Number(item.amount || 0);
                  const pct = Math.max(8, Math.round((amount / maxBar) * 100));
                  return (
                    <div key={item.month} className={styles.barCol}>
                      <span className={styles.barValue}>
                        {amount >= 1000000
                          ? `${(amount / 1000000).toFixed(1)}M`
                          : amount >= 1000
                          ? `${Math.round(amount / 1000)}k`
                          : amount}
                      </span>
                      <div
                        className={styles.bar}
                        style={{ height: `${pct}%` }}
                        title={`${item.month}: ${formatVnd(amount)}`}
                      />
                      <span className={styles.barLabel}>{item.month}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className={styles.twoColGrid}>
            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.recentUsers')}</h3>
                <Link to="/admin/users" className={styles.btn}>
                  {t('admin.common.viewAll')}
                </Link>
              </div>
              {recentUsers.length === 0 ? (
                <AdminEmptyState
                  icon="Users"
                  title={t('admin.dashboard.emptyUsersTitle')}
                  description={t('admin.dashboard.emptyUsersDesc')}
                />
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t('admin.users.colUser')}</th>
                        <th>{t('admin.users.colRole')}</th>
                        <th>{t('admin.common.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentUsers.map((u) => {
                        const verified = Boolean(u.isVerified ?? u.is_verified);
                        const roleKey = u.role || 'listener';
                        return (
                          <tr key={u.id}>
                            <td>
                              <div className={styles.rowMedia}>
                                <span className={styles.avatar}>
                                  {(u.username || '?').charAt(0).toUpperCase()}
                                </span>
                                <div>
                                  <div style={{ fontWeight: 600 }}>{u.username}</div>
                                  <div className={styles.monoCell}>{u.email}</div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className={`${styles.badge} ${u.role === 'admin' ? styles.badgeAccent : ''}`}>
                                {t(`admin.common.${roleKey}`, { defaultValue: roleKey })}
                              </span>
                            </td>
                            <td>
                              <span className={`${styles.badge} ${verified ? styles.badgeAccent : styles.badgeWarn}`}>
                                {verified ? t('admin.common.verified') : t('admin.common.pending')}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className={styles.card}>
              <div className={styles.cardHeader}>
                <h3 className={styles.cardTitle}>{t('admin.dashboard.recentPayments')}</h3>
                <Link to="/admin/premium" className={styles.btn}>
                  {t('admin.common.viewAll')}
                </Link>
              </div>
              {recentPayments.length === 0 ? (
                <AdminEmptyState
                  icon="Headphones"
                  title={t('admin.dashboard.emptyPaymentsTitle')}
                  description={t('admin.dashboard.emptyPaymentsDesc')}
                />
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t('admin.premium.colReference')}</th>
                        <th>{t('admin.premium.colAmount')}</th>
                        <th>{t('admin.common.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentPayments.map((p) => (
                        <tr key={p.id}>
                          <td className={styles.monoCell}>{p.referenceCode}</td>
                          <td className={styles.monoCell}>{formatVnd(p.amount)}</td>
                          <td>
                            <span className={`${styles.badge} ${paymentBadgeClass(p.status)}`}>
                              {t(`subscription.statuses.${p.status}`, { defaultValue: p.status })}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminDashboardPage;
