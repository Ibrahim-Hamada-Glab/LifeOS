"use client";

import { useState, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { createI18n, type Resources } from "./create-i18n";
import type { Language } from "./languages";

type I18nProviderProps = {
  language: Language;
  resources: Resources;
  children: ReactNode;
};

export function I18nProvider({ language, resources, children }: I18nProviderProps) {
  const [i18n] = useState(() => createI18n(language, resources));
  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
