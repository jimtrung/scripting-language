import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  getTurnstileConfig,
  loadTurnstileScript,
} from '../../../services/turnstile.service';
import styles from './TurnstileWidget.module.css';

export interface TurnstileWidgetHandle {
  reset: () => void;
  getToken: () => string;
}

export interface TurnstileWidgetProps {
  action: string;
  onTokenChange: (token: string | null) => void;
  onAvailabilityChange?: (enabled: boolean) => void;
  error?: string | null;
  className?: string;
  size?: 'normal' | 'compact' | 'flexible';
  /** Auto-refresh expired tokens (defaults to true) */
  autoRefresh?: boolean;
}

function detectTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'dark';
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'light' ? 'light' : 'dark';
}

export const TurnstileWidget = forwardRef<TurnstileWidgetHandle, TurnstileWidgetProps>(
  function TurnstileWidget(
    {
      action,
      onTokenChange,
      onAvailabilityChange,
      error,
      className,
      size = 'flexible',
      autoRefresh = true,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const widgetIdRef = useRef<string | null>(null);
    const tokenRef = useRef<string>('');
    const onTokenChangeRef = useRef(onTokenChange);
    const onAvailabilityChangeRef = useRef(onAvailabilityChange);

    onTokenChangeRef.current = onTokenChange;
    onAvailabilityChangeRef.current = onAvailabilityChange;

    const [enabled, setEnabled] = useState(false);
    const [siteKey, setSiteKey] = useState('');
    const [loading, setLoading] = useState(true);
    const [widgetError, setWidgetError] = useState<string | null>(null);

    useImperativeHandle(ref, () => ({
      reset: () => {
        tokenRef.current = '';
        onTokenChangeRef.current(null);
        setWidgetError(null);
        if (widgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.reset(widgetIdRef.current);
          } catch {
            // Ignore reset errors if widget unmounted
          }
        }
      },
      getToken: () => tokenRef.current,
    }));

    // 1. Load public Turnstile config from backend
    useEffect(() => {
      let cancelled = false;

      async function loadConfig() {
        const cfg = await getTurnstileConfig();
        if (cancelled) return;

        if (!cfg.enabled || !cfg.siteKey) {
          setEnabled(false);
          setSiteKey('');
          setLoading(false);
          onAvailabilityChangeRef.current?.(false);
          return;
        }

        setSiteKey(cfg.siteKey);
        setEnabled(true);
        onAvailabilityChangeRef.current?.(true);
      }

      void loadConfig();
      return () => {
        cancelled = true;
      };
    }, []);

    // 2. Render Turnstile widget once container is mounted in DOM
    useEffect(() => {
      if (!enabled || !siteKey) return;
      let cancelled = false;

      async function mountWidget() {
        setLoading(true);
        setWidgetError(null);

        try {
          const api = await loadTurnstileScript();
          if (cancelled || !containerRef.current) return;

          if (widgetIdRef.current) {
            try {
              api.remove(widgetIdRef.current);
            } catch {
              // Ignore cleanup errors
            }
            widgetIdRef.current = null;
          }

          const widgetId = api.render(containerRef.current, {
            sitekey: siteKey,
            action,
            theme: detectTheme(),
            size,
            'refresh-expired': autoRefresh ? 'auto' : 'manual',
            callback: (token: string) => {
              tokenRef.current = token;
              setWidgetError(null);
              onTokenChangeRef.current(token);
            },
            'expired-callback': () => {
              tokenRef.current = '';
              onTokenChangeRef.current(null);
              if (autoRefresh && widgetIdRef.current && window.turnstile) {
                try {
                  window.turnstile.reset(widgetIdRef.current);
                } catch {
                  // Ignore auto-refresh errors
                }
              } else {
                setWidgetError('Verification expired. Please verify again.');
              }
            },
            'timeout-callback': () => {
              tokenRef.current = '';
              onTokenChangeRef.current(null);
              setWidgetError('Verification timed out. Please retry.');
            },
            'error-callback': () => {
              tokenRef.current = '';
              onTokenChangeRef.current(null);
              setWidgetError('Verification check failed to load. Please retry.');
            },
          });

          widgetIdRef.current = widgetId;
          setLoading(false);
        } catch {
          if (cancelled) return;
          setLoading(false);
          setWidgetError('Unable to load human verification. Please check your connection and reload.');
        }
      }

      void mountWidget();

      return () => {
        cancelled = true;
        if (widgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Ignore unmount cleanup errors
          }
          widgetIdRef.current = null;
        }
      };
    }, [enabled, siteKey, action, size, autoRefresh]);

    if (!enabled) {
      return null;
    }

    const displayError = error || widgetError;

    return (
      <div
        className={`${styles.wrapper}${className ? ` ${className}` : ''}`}
        data-testid={`turnstile-widget-${action}`}
      >
        <div
          className={`${styles.widgetBox}${displayError ? ` ${styles.widgetBoxError}` : ''}`}
          aria-label="Human verification"
        >
          <div ref={containerRef} />
          {loading && !displayError && (
            <p className={styles.statusText} role="status" aria-live="polite">
              Loading verification…
            </p>
          )}
        </div>
        {displayError && (
          <p className={styles.errorText} role="alert" aria-live="assertive">
            {displayError}
          </p>
        )}
      </div>
    );
  },
);

export default TurnstileWidget;
