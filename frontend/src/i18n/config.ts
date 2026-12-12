import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import viTranslation from './locales/vi.json';
import enTranslation from './locales/en.json';

const SUPPORTED_LANGUAGES = ['vi', 'en'] as const;
const LANGUAGE_STORAGE_KEY = 'i18nextLng';

function normalizeLanguage(raw?: string | null): 'vi' | 'en' {
  const code = String(raw || '').toLowerCase().slice(0, 2);
  return code === 'en' ? 'en' : 'vi';
}

function getSavedLanguage(): 'vi' | 'en' {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (saved) return normalizeLanguage(saved);
    }
  } catch {
    // Ignore storage errors
  }
  return 'vi';
}

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      vi: {
        translation: viTranslation,
      },
      en: {
        translation: enTranslation,
      },
    },
    supportedLngs: [...SUPPORTED_LANGUAGES],
    fallbackLng: 'vi',
    lng: getSavedLanguage(),
    load: 'languageOnly',
    interpolation: {
      escapeValue: false,
    },
    detection: {
      order: ['localStorage'],
      lookupLocalStorage: LANGUAGE_STORAGE_KEY,
      caches: ['localStorage'],
    },
  });

i18n.on('languageChanged', (lng) => {
  const normalized = normalizeLanguage(lng);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage errors
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = normalized;
  }
});

export default i18n;
