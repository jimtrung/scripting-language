import React, { createContext, useCallback, useContext, useState } from 'react';
import { Icon } from '../../../components/Icons/Icons';
import styles from '../AdminLayout.module.css';

export type ToastVariant = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface AdminToastContextValue {
  notify: (message: string, variant?: ToastVariant) => void;
}

const AdminToastContext = createContext<AdminToastContextValue>({
  notify: () => {},
});

export const useAdminToast = () => useContext(AdminToastContext);

export const AdminToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, variant: ToastVariant = 'success') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 4200);
    },
    [dismiss],
  );

  return (
    <AdminToastContext.Provider value={{ notify }}>
      {children}
      <div
        className={styles.toastViewport}
        role="status"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`${styles.toast} ${
              toast.variant === 'error'
                ? styles.toastError
                : toast.variant === 'info'
                ? styles.toastInfo
                : styles.toastSuccess
            }`}
          >
            <span className={styles.toastIcon} aria-hidden="true">
              <Icon
                name={toast.variant === 'error' ? 'AlertTriangle' : 'Check'}
                size={15}
              />
            </span>
            <span className={styles.toastText}>{toast.message}</span>
            <button
              type="button"
              className={styles.toastClose}
              aria-label="Dismiss notification"
              onClick={() => dismiss(toast.id)}
            >
              <Icon name="Close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </AdminToastContext.Provider>
  );
};
