export const DEFAULT_ACCENT = "#6366F1";

export const ACCENT_SWATCHES = [
  "#6366F1",
  "#0EA5E9",
  "#10B981",
  "#F59E0B",
  "#F43F5E",
  "#8B5CF6",
  "#EC4899",
  "#14B8A6",
] as const;

export function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(y, m - 1, d));
}

export type TagOption = {
  id: string;
  name: string;
  color: string;
};

/**
 * Registers a tag via POST /api/tags, ignoring only 409 Conflict (already exists).
 * Returns the created tag, null if 409/duplicate, or throws on unexpected server/network errors.
 */
export async function registerTag(name: string): Promise<TagOption | null> {
  const response = await fetch("/api/tags", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (response.status === 409) return null;
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.error ?? `Could not register tag (${response.status})`);
  }
  return response.json();
}
