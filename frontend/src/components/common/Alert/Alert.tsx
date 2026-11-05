import type { ReactNode } from 'react';
import styles from './Alert.module.css';

interface AlertProps {
  variant?: 'error' | 'success' | 'info';
  /** Focus the alert when it appears — useful after a failed submit. */
  focusable?: boolean;
  children: ReactNode;
}

const roleFor = (variant: NonNullable<AlertProps['variant']>) =>
  variant === 'info' ? 'status' : 'alert';

/**
 * Inline status message. Uses `role="alert"` for error/success so screen readers
 * announce it, and can take focus after a failed submit via `focusable`.
 */
const Alert = ({ variant = 'error', focusable = false, children }: AlertProps) => {
  return (
    <div
      className={`${styles.alert} ${styles[variant]}`}
      role={roleFor(variant)}
      tabIndex={focusable ? -1 : undefined}
    >
      {children}
    </div>
  );
};

export default Alert;
