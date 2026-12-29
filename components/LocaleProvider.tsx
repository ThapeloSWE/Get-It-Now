"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { isLocale, localeCodes, translate } from "../lib/i18n";
import type { Locale, TranslationKey } from "../lib/i18n";

interface LocaleContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({
  children,
  initialLocale,
}: Readonly<{ children: React.ReactNode; initialLocale: Locale }>) {
  const [locale, setLocaleState] = useState(initialLocale);

  const setLocale = useCallback((nextLocale: Locale) => {
    setLocaleState(nextLocale);
    try {
      localStorage.setItem("gin_locale", nextLocale);
      document.cookie = `gin_locale=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
      document.documentElement.lang = {
        en: "en-ZA",
        se: "nso-ZA",
        zu: "zu-ZA",
        xh: "xh-ZA",
        af: "af-ZA",
      }[nextLocale];
    } catch (error) {
      console.warn("Locale preference could not be saved", error);
    }
  }, []);

  useEffect(() => {
    try {
      const savedLocale = localStorage.getItem("gin_locale");
      if (isLocale(savedLocale) && savedLocale !== initialLocale) {
        setLocale(savedLocale);
      }
    } catch (error) {
      console.warn("Locale preference could not be read", error);
    }
  }, [initialLocale, setLocale]);

  const value = useMemo<LocaleContextValue>(() => ({
    locale,
    setLocale,
    t: (key) => translate(locale, key),
  }), [locale, setLocale]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const context = useContext(LocaleContext);
  if (!context) throw new Error("useLocale must be used inside LocaleProvider.");
  return context;
}

export function LocaleSwitcher({ className = "" }: { className?: string }) {
  const { locale, setLocale, t } = useLocale();
  return <select
    className={`locale-switcher ${className}`.trim()}
    aria-label={t("language")}
    value={locale}
    onChange={(event) => {
      if (isLocale(event.target.value)) setLocale(event.target.value);
    }}
  >
    {localeCodes.map((code) => <option value={code} key={code}>{code.toUpperCase()}</option>)}
  </select>;
}
