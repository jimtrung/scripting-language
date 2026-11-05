import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/Icons/Icons';
import styles from './FormField.module.css';

interface FormFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string;
  label: string;
  icon?: IconName;
  error?: string;
  hint?: string;
  /** Slot rendered inside the input on the right (e.g. password visibility toggle). */
  trailing?: ReactNode;
}

/**
 * Labelled input with leading icon, error/hint wiring and aria-describedby.
 * Errors render inline and replace the hint (never both).
 */
const FormField = forwardRef<HTMLInputElement, FormFieldProps>(
  ({ id, label, icon, error, hint, trailing, className, ...inputProps }, ref) => {
    const describedById = error || hint ? `${id}-desc` : undefined;

    return (
      <div className={styles.field}>
        <label htmlFor={id} className={styles.label}>
          {label}
        </label>

        <div className={`${styles.control} ${error ? styles.controlError : ''}`}>
          {icon && (
            <span className={styles.leadingIcon} aria-hidden="true">
              <Icon name={icon} size={18} />
            </span>
          )}

          <input
            ref={ref}
            id={id}
            className={`${styles.input} ${icon ? styles.inputWithIcon : ''} ${className ?? ''}`}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedById}
            {...inputProps}
          />

          {trailing && <div className={styles.trailing}>{trailing}</div>}
        </div>

        {error && (
          <p id={describedById} className={styles.error} role="alert">
            {error}
          </p>
        )}
        {!error && hint && (
          <p id={describedById} className={styles.hint}>
            {hint}
          </p>
        )}
      </div>
    );
  },
);

FormField.displayName = 'FormField';

export default FormField;
