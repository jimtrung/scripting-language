import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './PasswordStrength.module.css';

const LABELS = ['', 'WEAK', 'FAIR', 'STRONG', 'EXCELLENT'] as const;
const TONES = ['', 'error', 'warning', 'good', 'best'] as const;

/** Score a password 0–4 from length and character classes (local, no deps). */
export const scorePassword = (password: string): number => {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;
  return score;
};

/**
 * Segmented password strength meter. Decorative bars + an aria-live text label
 * so screen reader users get the same feedback as sighted users.
 */
const PasswordStrength = ({ password }: { password: string }) => {
  const { t } = useTranslation();
  const score = useMemo(() => scorePassword(password), [password]);

  if (score === 0) return null;

  const label = LABELS[score];
  const tone = TONES[score];

  return (
    <div className={styles.wrap}>
      <div className={styles.bars} aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <span
            key={segment}
            className={`${styles.bar} ${segment <= score ? styles[tone] : ''}`}
          />
        ))}
      </div>
      <p className={styles.label} aria-live="polite">
        {t('auth.passwordStrengthLabel', { strength: t(`auth.passwordStrength.${label}`) })}
      </p>
    </div>
  );
};

export default PasswordStrength;
