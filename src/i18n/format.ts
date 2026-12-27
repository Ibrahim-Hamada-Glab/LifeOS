import { localeOf, type Language } from "./languages";

const MAX_FORMATTERS = 256;
const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(locale: string, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = options
    ? `${locale}:${Object.entries(options)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${String(v)}`)
        .join("&")}`
    : locale;
  let formatter = formatters.get(key);
  if (!formatter) {
    if (formatters.size >= MAX_FORMATTERS) formatters.clear();
    formatter = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

export function formatDate(
  language: Language,
  date: Date | number | string,
  options?: Intl.DateTimeFormatOptions,
): string {
  const value = date instanceof Date ? date : new Date(date);
  return getFormatter(localeOf(language), options).format(value);
}

export function formatShortIsoDate(language: Language, isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return formatDate(language, new Date(y, m - 1, d), { month: "short", day: "numeric" });
}
