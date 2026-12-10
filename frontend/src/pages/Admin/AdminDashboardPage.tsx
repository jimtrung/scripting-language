import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icons/Icons';
import { adminApi, type DashboardStats } from '../../api/admin.api';
import { formatVnd } from '../../api/premium.api';
import styles from './AdminLayout.module.css';

const AdminDashboardPage = () => {
  const { t } = useTranslation();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    adminApi
      .getStats()
      .then((data) => {
        if (active) setStats(data);
      })
      .catch((err) => {
        if (active) setError(err?.response?.data?.message || 'Failed to load dashboard statistics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const maxBar = useMemo(() => {
    const vals = (stats?.monthlyRevenue || []).map((m) => Number(m.amount || 0));
    return Math.max(...vals, 1);
  }, [stats]);

  if (loading) {
    return <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading dashboard...</p>;
  }

  return (
    <div>
      <header className={styles.pageHeader}>
        <div>
          <h2 className={styles.pageTitle}>{t('common.dashboard')}</h2>
          <p className={styles.pageSub}>Platform overview, catalog metrics, and quick navigation.</p>
        </div>
        <div className={styles.toolbar}>
          <Link to="/admin/users" className={styles.btn}>
            Manage Users
          </Link>
          <Link to="/admin/premium" className={`${styles.btn} ${styles.btnPrimary}`}>
            Premium & Payments
          </Link>
        </div>
      </header>

      {error && <div className={styles.errorBox}>{error}</div>}

      <div className={styles.statsGrid}>
        <div className={styles.statCard}>
          <span className={styles.statIcon} style={{ color: 'var(--accent-primary)' }}>
            <Icon name="Users" size={20} />
          </span>
          <div>
            <span className={styles.statLabel}>{t('common.totalUsers')}</span>
            <span className={styles.statValue}>{(stats?.totalUsers ?? 0).toLocaleString()}</span>
            {stats?.userGrowth !== undefined && (
              <span className={styles.statHint}>+{stats.userGrowth}% {t('common.growth')}</span>
            )}
          </div>
        </div>

        <div className={styles.statCard}>
          <span className={styles.statIcon} style={{ color: 'var(--accent-lilac)' }}>
            <Icon name="Mic" size={20} />
          </span>
          <div>
            <span className={styles.statLabel}>{t('common.totalArtists')}</span>
            <span className={styles.statValue}>{(stats?.totalArtists ?? 0).toLocaleString()}</span>
          </div>
        </div>

        <div className={styles.statCard}>
          <span className={styles.statIcon} style={{ color: 'var(--accent-sky)' }}>
            <Icon name="Music" size={20} />
          </span>
          <div>
            <span className={styles.statLabel}>{t('common.totalTracks')}</span>
            <span className={styles.statValue}>{(stats?.totalTracks ?? 0).toLocaleString()}</span>
          </div>
        </div>

        <div className={styles.statCard}>
          <span className={styles.statIcon} style={{ color: 'var(--accent-mint)' }}>
            <Icon name="Headphones" size={20} />
          </span>
          <div>
            <span className={styles.statLabel}>Revenue</span>
            <span className={styles.statValue}>{formatVnd(stats?.totalRevenue ?? 0)}</span>
          </div>
        </div>
      </div>

      <section className={styles.card}>
        <h3 style={{ margin: '0 0 12px', fontSize: 14, fontWeight: 700 }}>
          Platform Activity (Last 6 Months)
        </h3>
        <div className={styles.barChart}>
          {(stats?.monthlyRevenue || []).map((item) => {
            const pct = Math.max(6, Math.round((Number(item.amount || 0) / maxBar) * 100));
            return (
              <div key={item.month} className={styles.barCol}>
                <div
                  className={styles.bar}
                  style={{ height: `${pct}%` }}
                  title={`${item.month}: ${formatVnd(item.amount)}`}
                />
                <span className={styles.barLabel}>{item.month}</span>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default AdminDashboardPage;
