import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icons/Icons';
import {
  premiumApi,
  formatVnd,
  computeYearlySavings,
  type BillingInterval,
  type PremiumBillingPlan,
  type MySubscriptionResponse,
} from '../../api/premium.api';
import styles from './PremiumPage.module.css';

const PremiumPage = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [plans, setPlans] = useState<PremiumBillingPlan[]>([]);
  const [mySub, setMySub] = useState<MySubscriptionResponse | null>(null);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('monthly');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const faqItems = useMemo(
    () => [
      { q: t('premium.faq1Q'), a: t('premium.faq1A') },
      { q: t('premium.faq2Q'), a: t('premium.faq2A') },
      { q: t('premium.faq3Q'), a: t('premium.faq3A') },
      { q: t('premium.faq4Q'), a: t('premium.faq4A') },
    ],
    [t],
  );

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        setLoading(true);
        const [plansData, subData] = await Promise.all([
          premiumApi.getPlans(),
          premiumApi.getMySubscription().catch(() => null),
        ]);
        if (!active) return;
        setPlans(plansData);
        setMySub(subData);
      } catch (err: any) {
        if (!active) return;
        setError(err?.response?.data?.message || t('premium.loadError'));
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [t]);

  const monthlyPlan = useMemo(
    () => plans.find((p) => p.billingInterval === 'monthly') || null,
    [plans],
  );

  const yearlyPlan = useMemo(
    () => plans.find((p) => p.billingInterval === 'yearly') || null,
    [plans],
  );

  const activePlan = billingInterval === 'yearly' ? yearlyPlan || monthlyPlan : monthlyPlan || yearlyPlan;

  const savings = useMemo(() => {
    if (!monthlyPlan || !yearlyPlan) {
      return { savedAmount: 0, savedPercent: 0, effectiveMonthly: 0 };
    }
    return computeYearlySavings(monthlyPlan.price, yearlyPlan.price);
  }, [monthlyPlan, yearlyPlan]);

  const handleSubscribe = () => {
    if (!activePlan) return;
    navigate(`/premium/checkout?interval=${activePlan.billingInterval}`);
  };

  const isAlreadyPremium = Boolean(mySub?.entitlements?.isPremium);
  const dateLocale = i18n.language?.startsWith('vi') ? 'vi-VN' : 'en-US';

  return (
    <div className={styles.page}>
      {isAlreadyPremium && (
        <div className={styles.statusBanner}>
          <div>
            <strong>{t('premium.activeBanner')}</strong> (
            {mySub?.entitlements?.billingInterval === 'yearly'
              ? t('premium.yearly')
              : t('premium.monthly')}
            )
            {mySub?.entitlements?.expiresAt && (
              <span>
                {' · '}
                {t('premium.validUntil', {
                  date: new Date(mySub.entitlements.expiresAt).toLocaleDateString(dateLocale),
                })}
              </span>
            )}
          </div>
          <Link to="/subscription" className={styles.secondaryBtn}>
            {t('premium.manageSubscription')}
          </Link>
        </div>
      )}

      <section className={styles.hero}>
        <span className={styles.heroBadge}>{t('premium.badge')}</span>
        <h1 className={styles.heroTitle}>{t('premium.heroTitle')}</h1>
        <p className={styles.heroSubtitle}>{t('premium.heroSubtitle')}</p>
        <div className={styles.heroActions}>
          <a href="#premium-plan" className={styles.primaryBtn}>
            {isAlreadyPremium ? t('premium.viewBillingOptions') : t('premium.getPremium')}
          </a>
          <Link to="/subscription" className={styles.secondaryBtn}>
            {t('premium.subscriptionDashboard')}
          </Link>
        </div>
      </section>

      {error && <div className={styles.errorBox}>{error}</div>}

      <section id="premium-plan" style={{ marginBottom: 34 }}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>{t('premium.planHeading')}</h2>
          <div className={styles.billingToggle} role="group" aria-label={t('checkout.billingIntervalLabel')}>
            <button
              type="button"
              className={`${styles.toggleBtn} ${billingInterval === 'monthly' ? styles.toggleBtnActive : ''}`}
              onClick={() => setBillingInterval('monthly')}
              disabled={!monthlyPlan}
            >
              {t('premium.monthly')}
            </button>
            <button
              type="button"
              className={`${styles.toggleBtn} ${billingInterval === 'yearly' ? styles.toggleBtnActive : ''}`}
              onClick={() => setBillingInterval('yearly')}
              disabled={!yearlyPlan}
            >
              {t('premium.yearly')}
              {savings.savedPercent > 0 && (
                <span className={styles.savingsPill}>
                  {t('premium.savePercent', { percent: savings.savedPercent })}
                </span>
              )}
            </button>
          </div>
        </div>

        {loading ? (
          <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>{t('premium.loadingPricing')}</p>
        ) : activePlan ? (
          <article className={`${styles.planCard} ${styles.planCardFeatured}`} style={{ maxWidth: 640 }}>
            <div className={styles.planTop}>
              <h3 className={styles.planName}>{t('premium.planHeading')}</h3>
              <span className={styles.planTag}>
                {activePlan.billingInterval === 'yearly'
                  ? t('premium.duration12Months')
                  : t('premium.duration1Month')}
              </span>
            </div>

            <p className={styles.planDesc}>{t('premium.heroSubtitle')}</p>

            <div className={styles.priceBlock}>
              <div>
                <span className={styles.priceAmount}>{formatVnd(activePlan.price)}</span>
                <span className={styles.pricePeriod}>
                  {activePlan.billingInterval === 'yearly' ? t('premium.perYear') : t('premium.perMonth')}
                </span>
              </div>
              {activePlan.billingInterval === 'yearly' && savings.savedAmount > 0 ? (
                <div className={styles.priceSub}>
                  {t('premium.yearlySavingsDetail', {
                    monthly: formatVnd(savings.effectiveMonthly),
                    saved: formatVnd(savings.savedAmount),
                    percent: savings.savedPercent,
                  })}
                </div>
              ) : (
                <div className={styles.priceSub}>
                  {t('premium.billedEvery', {
                    count: activePlan.durationMonths,
                    unit: activePlan.durationMonths === 1 ? t('premium.monthUnit') : t('premium.monthsUnit'),
                    currency: activePlan.currency || 'VND',
                  })}
                </div>
              )}
            </div>

            <ul className={styles.featureList}>
              {(activePlan.features || []).map((feat) => (
                <li key={feat.code} className={styles.featureItem}>
                  <span className={styles.checkIcon}>
                    <Icon name="Check" size={14} />
                  </span>
                  <span>{t(`premium.features.${feat.code}`, { defaultValue: feat.name })}</span>
                </li>
              ))}
            </ul>

            {isAlreadyPremium ? (
              <Link to="/subscription" className={styles.primaryBtn}>
                {t('premium.manageYourPremium')}
              </Link>
            ) : (
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={handleSubscribe}
              >
                {activePlan.billingInterval === 'yearly'
                  ? t('premium.subscribeYearly')
                  : t('premium.subscribeMonthly')}
              </button>
            )}
          </article>
        ) : (
          <div className={styles.errorBox}>{t('premium.noActiveOptions')}</div>
        )}
      </section>

      <section>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>{t('premium.faqHeading')}</h2>
        </div>
        <div className={styles.faqList}>
          {faqItems.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className={styles.faqItem}>
                <button
                  type="button"
                  className={styles.faqButton}
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                >
                  <span>{item.q}</span>
                  <Icon name={isOpen ? 'ChevronUp' : 'ChevronDown'} size={16} />
                </button>
                {isOpen && <div className={styles.faqAnswer}>{item.a}</div>}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default PremiumPage;
