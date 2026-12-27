"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { createI18n, type Resources } from "./create-i18n";
import type { Language } from "./languages";

const TimeZoneContext = createContext<string | undefined>(undefined);

/** Returns the active IANA timezone supplied by SSR (browser `lifeos_tz` cookie or fallback). */
export function useTimeZone(): string | undefined {
  return useContext(TimeZoneContext);
}

type I18nProviderProps = {
  language: Language;
  resources: Resources;
  timeZone?: string;
  children: ReactNode;
};

export function I18nProvider({ language, resources, timeZone, children }: I18nProviderProps) {
  const [i18n] = useState(() => createI18n(language, resources));
  return (
    <TimeZoneContext value={timeZone}>
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    </TimeZoneContext>
  );
}
