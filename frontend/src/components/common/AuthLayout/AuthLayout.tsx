import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import styles from './AuthLayout.module.css';

interface AuthLayoutProps {
  /** Mono overline above the form heading, e.g. "Sign in — Resonance" */
  overline: string;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** Bottom slot of the form panel, e.g. the "already have an account" line */
  footer?: ReactNode;
}

/**
 * Resonance auth shell.
 *
 * Split composition on wide screens: an editorial artwork panel on the left and
 * a focused form column on the right. Below 1024px the artwork collapses into a
 * compact brand bar so the form gets the whole viewport.
 */
const WaveMark = () => (
  <svg viewBox="0 0 28 28" focusable="false" aria-hidden="true">
    <rect x="1" y="1" width="26" height="26" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 17v-6M12 20V8M16 18v-8M20 15v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const ROTATION = [
  { cover: '/covers/resonance-03.jpg', title: 'Late Night in Sài Gòn', meta: 'PLAYLIST · 04 TRACKS' },
  { cover: '/covers/resonance-02.jpg', title: 'Velvet Frequencies', meta: 'PLAYLIST · 04 TRACKS' },
  { cover: '/covers/resonance-05.png', title: 'Neon Monsoon', meta: 'PLAYLIST · 03 TRACKS' },
] as const;

const AuthLayout = ({ overline, title, subtitle, children, footer }: AuthLayoutProps) => {
  return (
    <div className={styles.page}>
      <a href="#auth-form" className="skip-link">
        Skip to form
      </a>

      {/* Artwork / editorial panel */}
      <aside className={styles.artPanel} aria-hidden="true">
        <div className={styles.artTop}>
          <Link to="/" className={styles.brand}>
            <span className={styles.brandMark}>
              <WaveMark />
            </span>
            <span className={styles.brandName}>resonance</span>
            <span className={styles.brandTag}>beta</span>
          </Link>
        </div>

        <div className={styles.artBody}>
          <p className={styles.artOverline}>AFTER-HOURS LISTENING</p>
          <h2 className={styles.artHeadline}>
            The music worth losing sleep over.
          </h2>
          <p className={styles.artSub}>
            Curated signal over algorithmic noise. One room, the whole catalogue,
            and the hours between midnight and morning.
          </p>
        </div>

        <ul className={styles.artList}>
          {ROTATION.map((item) => (
            <li key={item.title} className={styles.artRow}>
              <span
                className={styles.artCover}
                style={{ backgroundImage: `url(${item.cover})` }}
              />
              <span className={styles.artMeta}>
                <span className={styles.artRowTitle}>{item.title}</span>
                <span className={styles.artRowMeta}>{item.meta}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className={styles.artFooter}>
          <span>EST. 2026</span>
          <span>CATALOGUE 01</span>
        </div>
      </aside>

      {/* Form panel */}
      <main className={styles.formPanel} id="auth-form" tabIndex={-1}>
        <div className={styles.formInner}>
          <div className={styles.mobileBrand}>
            <Link to="/" className={styles.brand}>
              <span className={styles.brandMark}>
                <WaveMark />
              </span>
              <span className={styles.brandName}>resonance</span>
            </Link>
          </div>

          <p className={styles.overline}>{overline}</p>
          {title && <h1 className={styles.title}>{title}</h1>}
          {subtitle && <p className={styles.subtitle}>{subtitle}</p>}

          <div className={styles.slot}>{children}</div>

          {footer && <div className={styles.footer}>{footer}</div>}
        </div>
      </main>
    </div>
  );
};

export default AuthLayout;
