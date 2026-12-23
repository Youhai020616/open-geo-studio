import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { en, type TranslationDictionary } from "./en.js";
import { zh } from "./zh.js";

export type Locale = "en" | "zh";

const STORAGE_KEY = "open-geo-studio:locale";

const DICTIONARIES: Record<Locale, TranslationDictionary> = {
  en,
  zh,
};

type DotKeys<T> = {
  [K in keyof T & string]: {
    [P in keyof T[K] & string]: `${K}.${P}`;
  }[keyof T[K] & string];
}[keyof T & string];

export type TranslationKey = DotKeys<TranslationDictionary>;

export interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function detectInitialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "zh") {
      return saved;
    }
    const navLang = navigator.language?.toLowerCase() ?? "";
    if (navLang.startsWith("zh")) {
      return "zh";
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return "en";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // Ignore storage errors
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === "en" ? "zh" : "en"));
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>): string => {
      const [section, field] = key.split(".") as [keyof TranslationDictionary, string];
      const dict = DICTIONARIES[locale];
      const sectionObj = dict[section] as Record<string, string> | undefined;
      let template = sectionObj?.[field] ?? key;

      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          template = template.replaceAll(`{${k}}`, String(v));
        }
      }
      return template;
    },
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, toggleLocale, t }),
    [locale, setLocale, toggleLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return ctx;
}
