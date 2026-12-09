import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icons/Icons';
import {
  premiumApi,
  formatVnd,
  computeAnnualSavings,
  type SubscriptionPlan,
  type MySubscriptionResponse,
} from '../../api/premium.api';
import styles from './PremiumPage.module.css';

const FAQ_ITEMS = [
  {
    q: 'How do MoMo and VietQR payments activate Premium?',
    a: 'After you complete payment via MoMo or VietQR bank transfer, our backend verifies the signed payment callback or bank reconciliation before activating your subscription. Generating a QR code alone never activates Premium.',
  },
  {
    q: 'What happens if I cancel my subscription?',
    a: 'Cancelling stops future renewals while keeping all Premium features active until the end of your current paid billing period.',
  },
  {
    q: 'How does Premium Student verification work?',
    a: 'Submit your school details and student ID document from the Subscription Dashboard. Once an administrator approves your verification, you can subscribe to the discounted Student plan.',
  },
  {
    q: 'How does Premium Family share access?',
    a: 'The Family owner creates a family group and invites members by email with secure expiring invitation tokens. Every member keeps their own playlists, favourites, and listening history.',
  },
];

const PremiumPage = () => {
  const navigate = useNavigate();
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [mySub, setMySub] = useState<MySubscriptionResponse | null>(null);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('monthly');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
        setError(err?.response?.data?.message || 'Unable to load subscription plans.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, []);

  const paidPlans = useMemo(
    () => plans.filter((p) => p.planType !== 'free'),
    [plans],
  );

  const freePlan = useMemo(
    () => plans.find((p) => p.planType === 'free') || null,
    [plans],
  );

  const allFeatureCodes = useMemo(() => {
    const map = new Map<string, string>();
    for (const plan of plans) {
      for (const f of plan.features || []) {
        if (!map.has(f.code)) {
          map.set(f.code, f.name);
        }
      }
    }
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [plans]);

  const maxAnnualSavingsPercent = useMemo(() => {
    return paidPlans.reduce((best, plan) => {
      const { savedPercent } = computeAnnualSavings(plan);
      return Math.max(best, savedPercent);
    }, 0);
  }, [paidPlans]);

  const handleSelectPlan = (plan: SubscriptionPlan) => {
    if (plan.planType === 'free') return;
    navigate(`/premium/checkout?plan=${encodeURIComponent(plan.code)}&interval=${billingInterval}`);
  };

  return (
    <div className={styles.page}>
      {mySub?.entitlements?.isPremium && (
        <div className={styles.statusBanner}>
          <div>
            <strong>Active Membership:</strong> {mySub.entitlements.planName}{' '}
            ({mySub.entitlements.source === 'family' ? 'via Family Group' : mySub.entitlements.status})
            {mySub.entitlements.expiresAt && (
              <span>
                {' · '}Valid until {new Date(mySub.entitlements.expiresAt).toLocaleDateString()}
              </span>
            )}
          </div>
          <Link to="/subscription" className={styles.secondaryBtn}>
            Manage Subscription
          </Link>
        </div>
      )}

      <section className={styles.hero}>
        <span className={styles.heroBadge}>Resonance Premium</span>
        <h1 className={styles.heroTitle}>
          Uninterrupted lossless sound, built for everyday listening.
        </h1>
        <p className={styles.heroSubtitle}>
          Stream ad-free with high-bitrate and lossless audio, unlimited skips, exclusive releases,
          and flexible plans for individuals, students, and families. Pay securely with MoMo or VietQR.
        </p>
        <div className={styles.heroActions}>
          <a href="#plans" className={styles.primaryBtn}>
            Explore Plans
          </a>
          <Link to="/subscription" className={styles.secondaryBtn}>
            Subscription Dashboard
          </Link>
        </div>
      </section>

      <section className={styles.benefitsStrip} aria-label="Premium highlights">
        <div className={styles.benefitCard}>
          <h3 className={styles.benefitTitle}>Ad-Free Streaming</h3>
          <p className={styles.benefitDesc}>Zero audio interruptions across playlists, albums, and stations.</p>
        </div>
        <div className={styles.benefitCard}>
          <h3 className={styles.benefitTitle}>Lossless & High Quality</h3>
          <p className={styles.benefitDesc}>Unlock studio-grade lossless streams where available.</p>
        </div>
        <div className={styles.benefitCard}>
          <h3 className={styles.benefitTitle}>Unlimited Skips</h3>
          <p className={styles.benefitDesc}>Jump freely through any queue or curated playlist.</p>
        </div>
        <div className={styles.benefitCard}>
          <h3 className={styles.benefitTitle}>MoMo & VietQR</h3>
          <p className={styles.benefitDesc}>Fast VND checkout with server-verified payment activation.</p>
        </div>
      </section>

      {error && <div className={styles.errorBox}>{error}</div>}

      <section id="plans">
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Choose Your Plan</h2>
          <div className={styles.billingToggle} role="group" aria-label="Billing interval">
            <button
              type="button"
              className={`${styles.toggleBtn} ${billingInterval === 'monthly' ? styles.toggleBtnActive : ''}`}
              onClick={() => setBillingInterval('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              className={`${styles.toggleBtn} ${billingInterval === 'annual' ? styles.toggleBtnActive : ''}`}
              onClick={() => setBillingInterval('annual')}
            >
              Annual
              {maxAnnualSavingsPercent > 0 && (
                <span className={styles.savingsPill}>Save up to {maxAnnualSavingsPercent}%</span>
              )}
            </button>
          </div>
        </div>

        {loading ? (
          <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading plans...</p>
        ) : (
          <div className={styles.plansGrid}>
            {paidPlans.map((plan) => {
              const isAnnual = billingInterval === 'annual';
              const price = isAnnual ? plan.annualPrice : plan.monthlyPrice;
              const savings = computeAnnualSavings(plan);
              const isCurrent =
                mySub?.entitlements?.isPremium && mySub.entitlements.planCode === plan.code;
              const isFeatured = plan.planType === 'individual';

              return (
                <article
                  key={plan.id}
                  className={`${styles.planCard} ${isFeatured ? styles.planCardFeatured : ''}`}
                >
                  <div className={styles.planTop}>
                    <h3 className={styles.planName}>{plan.name}</h3>
                    {isFeatured && <span className={styles.planTag}>Popular</span>}
                    {plan.planType === 'family' && plan.maxFamilyMembers > 1 && (
                      <span className={styles.planTag}>Up to {plan.maxFamilyMembers} accounts</span>
                    )}
                    {plan.planType === 'student' && (
                      <span className={styles.planTag}>Student Discount</span>
                    )}
                  </div>

                  <p className={styles.planDesc}>{plan.description}</p>

                  <div className={styles.priceBlock}>
                    <div>
                      <span className={styles.priceAmount}>{formatVnd(price)}</span>
                      <span className={styles.pricePeriod}>/{isAnnual ? 'year' : 'month'}</span>
                    </div>
                    {isAnnual && savings.savedAmount > 0 ? (
                      <div className={styles.priceSub}>
                        {formatVnd(savings.effectiveMonthly)}/month · Save {formatVnd(savings.savedAmount)} ({savings.savedPercent}%)
                      </div>
                    ) : (
                      <div className={styles.priceSub}>
                        Billed monthly in {plan.currency || 'VND'}
                      </div>
                    )}
                  </div>

                  <ul className={styles.featureList}>
                    {(plan.features || []).map((feat) => (
                      <li key={feat.code} className={styles.featureItem}>
                        <span className={styles.checkIcon}>
                          <Icon name="Check" size={14} />
                        </span>
                        <span>{feat.name}</span>
                      </li>
                    ))}
                  </ul>

                  <button
                    type="button"
                    className={isFeatured ? styles.primaryBtn : styles.secondaryBtn}
                    onClick={() => handleSelectPlan(plan)}
                    disabled={isCurrent}
                  >
                    {isCurrent
                      ? 'Current Plan'
                      : mySub?.entitlements?.isPremium
                      ? `Switch to ${plan.name}`
                      : `Get ${plan.name}`}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {allFeatureCodes.length > 0 && (
        <section style={{ marginBottom: 36 }}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>Free vs Premium Comparison</h2>
          </div>
          <div className={styles.comparisonWrap}>
            <table className={styles.comparisonTable}>
              <thead>
                <tr>
                  <th>Feature</th>
                  <th>{freePlan?.name || 'Free'}</th>
                  {paidPlans.map((p) => (
                    <th key={p.id}>{p.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {allFeatureCodes.map((feat) => {
                  const freeHas = (freePlan?.features || []).some((f) => f.code === feat.code);
                  return (
                    <tr key={feat.code}>
                      <td>{feat.name}</td>
                      <td className={freeHas ? styles.yesCell : styles.noCell}>
                        {freeHas ? 'Included' : '—'}
                      </td>
                      {paidPlans.map((plan) => {
                        const has = (plan.features || []).some((f) => f.code === feat.code);
                        return (
                          <td key={plan.id} className={has ? styles.yesCell : styles.noCell}>
                            {has ? 'Included' : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Frequently Asked Questions</h2>
        </div>
        <div className={styles.faqList}>
          {FAQ_ITEMS.map((item, idx) => {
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
