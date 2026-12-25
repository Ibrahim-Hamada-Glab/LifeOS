import { addDays } from "@/lib/date";

export type IsoDateRange = {
  from: string;
  to: string;
};

/**
 * Inserts `added` into a sorted list of disjoint ISO date intervals, merging only
 * intervals that overlap or touch directly (prev.to >= addDays(next.from, -1)).
 * Unfetched gaps between disjoint ranges are never bridged.
 */
export function mergeDateRanges(existing: readonly IsoDateRange[], added: IsoDateRange): IsoDateRange[] {
  const combined = [...existing, added].sort((a, b) => a.from.localeCompare(b.from));
  const merged: IsoDateRange[] = [];

  for (const range of combined) {
    if (merged.length === 0) {
      merged.push({ ...range });
      continue;
    }
    const last = merged[merged.length - 1];
    const adjacentLimit = addDays(last.to, 1);
    if (range.from <= adjacentLimit) {
      if (range.to > last.to) {
        last.to = range.to;
      }
    } else {
      merged.push({ ...range });
    }
  }

  return merged;
}

/** Returns true only when `target` is completely covered by one of the merged loaded ranges. */
export function isDateRangeCovered(loaded: readonly IsoDateRange[], target: IsoDateRange): boolean {
  return loaded.some((range) => range.from <= target.from && range.to >= target.to);
}
