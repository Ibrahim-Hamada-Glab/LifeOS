"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatDate, formatShortIsoDate } from "./format";
import { DEFAULT_LANGUAGE, LANGUAGES, type Language } from "./languages";
import { useTimeZone } from "./provider";

function toLanguage(value: string | undefined): Language {
  return LANGUAGES.includes(value as Language) ? (value as Language) : DEFAULT_LANGUAGE;
}

export function useFormat() {
  const { i18n } = useTranslation();
  const timeZone = useTimeZone();
  const language = toLanguage(i18n.resolvedLanguage ?? i18n.language);
  return useMemo(
    () => ({
      language,
      timeZone,
      date: (date: Date | number | string, options?: Intl.DateTimeFormatOptions) => {
        // Apply the active browser/request timezone to UTC timestamps (strings/epoch ms), while
        // leaving local calendar Date instances (`new Date(y, m - 1, d)`) untouched.
        const effectiveOptions =
          timeZone && !(date instanceof Date) && options?.timeZone === undefined
            ? { ...options, timeZone }
            : options;
        return formatDate(language, date, effectiveOptions);
      },
      shortDate: (iso: string) => formatShortIsoDate(language, iso),
    }),
    [language, timeZone],
  );
}
