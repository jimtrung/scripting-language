import { authApi } from '../api/auth.api';

export interface TurnstilePublicConfig {
  enabled: boolean;
  provider: string;
  siteKey: string;
  loginFailureThreshold: number;
}

export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
  size?: 'normal' | 'compact' | 'flexible';
  language?: string;
  'refresh-expired'?: 'auto' | 'manual' | 'never';
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: (errorCode?: string | number) => void;
  'timeout-callback'?: () => void;
}

export interface TurnstileApi {
  render: (container: HTMLElement | string, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
  getResponse: (widgetId?: string) => string | undefined;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api-script';
const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let cachedConfig: TurnstilePublicConfig | null = null;
let configPromise: Promise<TurnstilePublicConfig> | null = null;
let scriptPromise: Promise<TurnstileApi> | null = null;

export function isCaptchaRequiredError(err: any): boolean {
  const data = err?.response?.data;
  if (!data) return false;
  if (data.captchaRequired === true) return true;
  const code = String(data.code || '');
  return (
    code === 'CAPTCHA_REQUIRED' ||
    code === 'CAPTCHA_INVALID' ||
    code === 'CAPTCHA_EXPIRED' ||
    code === 'CAPTCHA_REPLAY' ||
    code === 'CAPTCHA_ACTION_MISMATCH' ||
    code === 'CAPTCHA_HOSTNAME_MISMATCH'
  );
}

export async function getTurnstileConfig(forceRefresh = false): Promise<TurnstilePublicConfig> {
  if (!forceRefresh && cachedConfig) {
    return cachedConfig;
  }
  if (!forceRefresh && configPromise) {
    return configPromise;
  }

  configPromise = authApi
    .getCaptchaConfig()
    .then((res: any) => {
      const envSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();
      const cfg: TurnstilePublicConfig = {
        enabled: Boolean(res?.enabled && res?.provider === 'turnstile' && (res?.siteKey || envSiteKey)),
        provider: res?.provider || 'none',
        siteKey: (res?.siteKey || envSiteKey || '').trim(),
        loginFailureThreshold: Number(res?.loginFailureThreshold) || 3,
      };
      cachedConfig = cfg;
      return cfg;
    })
    .catch(() => {
      const fallback: TurnstilePublicConfig = {
        enabled: false,
        provider: 'none',
        siteKey: '',
        loginFailureThreshold: 3,
      };
      return fallback;
    })
    .finally(() => {
      configPromise = null;
    });

  return configPromise;
}

export function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Turnstile cannot load outside a browser'));
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (scriptPromise) {
    return scriptPromise;
  }

  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      const checkInterval = window.setInterval(() => {
        if (window.turnstile) {
          window.clearInterval(checkInterval);
          resolve(window.turnstile);
        }
      }, 50);
      window.setTimeout(() => {
        window.clearInterval(checkInterval);
        if (window.turnstile) {
          resolve(window.turnstile);
        } else {
          scriptPromise = null;
          reject(new Error('Timed out waiting for Cloudflare Turnstile'));
        }
      }, 10_000);
      return;
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        scriptPromise = null;
        reject(new Error('Cloudflare Turnstile API failed to initialize'));
      }
    };
    script.onerror = () => {
      script.remove();
      scriptPromise = null;
      reject(new Error('Failed to load Cloudflare Turnstile script'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export function resetTurnstileConfigCache(): void {
  cachedConfig = null;
  configPromise = null;
  scriptPromise = null;
}
