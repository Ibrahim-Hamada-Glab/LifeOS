import type { TFunction } from "i18next";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTFunction = TFunction<any, any>;

/** Formats minutes as compact localized text such as "25m", "1h", or "1h 15m". */
export function formatFocusDuration(t: AnyTFunction, totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  if (safe < 60) {
    return String(t("focus:duration.minutes", { count: safe }));
  }
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (minutes === 0) {
    return String(t("focus:duration.hours", { count: hours }));
  }
  return String(t("focus:duration.hoursMinutes", { hours, minutes }));
}
