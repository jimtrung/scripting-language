import { useState, forwardRef } from 'react';
import { useTranslation } from 'react-i18next';
import FormField from '../FormField';
import { Icon } from '@/components/Icons/Icons';
import type { ComponentProps } from 'react';
import styles from './PasswordField.module.css';

interface PasswordFieldProps extends Omit<ComponentProps<typeof FormField>, 'type' | 'trailing'> {
  showLabel?: string;
  hideLabel?: string;
}

/**
 * Password input with a keyboard-operable visibility toggle.
 * Toggle exposes its state via aria-pressed and an accessible name.
 */
const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  ({ showLabel, hideLabel, ...fieldProps }, ref) => {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(false);

    const show = showLabel ?? t('auth.showPassword');
    const hide = hideLabel ?? t('auth.hidePassword');

    return (
      <FormField
        ref={ref}
        type={visible ? 'text' : 'password'}
        icon="Lock"
        autoComplete={fieldProps.autoComplete ?? 'current-password'}
        {...fieldProps}
        trailing={
          <button
            type="button"
            className={styles.toggle}
            onClick={() => setVisible((prev) => !prev)}
            aria-pressed={visible}
            aria-label={visible ? hide : show}
            title={visible ? hide : show}
          >
            <Icon name={visible ? 'EyeOff' : 'Eye'} size={18} />
          </button>
        }
      />
    );
  },
);

PasswordField.displayName = 'PasswordField';

export default PasswordField;
