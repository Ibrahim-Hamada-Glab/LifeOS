import { todayLocal } from "@/lib/date";

/** The dashboard lists only dated tasks, so one added there without a date would not show up. */
export function defaultDueDate(pathname: string): string {
  return pathname === "/" ? todayLocal() : "";
}
