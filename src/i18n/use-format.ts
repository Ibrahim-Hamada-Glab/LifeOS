"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatDate, formatShortIsoDate } from "./format";
import { DEFAULT_LANGUAGE, LANGUAGES, type Language } from "./languages";

function toLanguage(value: string | undefined): Language {
  return LANGUAGES.includes(value as Language) ? (value as Language) : DEFAULT_LANGUAGE;
}

export function useFormat() {
  const { i18n } = useTranslation();
  const language = toLanguage(i18n.resolvedLanguage ?? i18n.language);
  return useMemo(
    () => ({
      language,
      date: (date: Date | number | string, options?: Intl.DateTimeFormatOptions) =>
        formatDate(language, date, options),
      shortDate: (iso: string) => formatShortIsoDate(language, iso),
    }),
    [language],
  );
}
