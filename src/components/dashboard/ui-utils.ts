import { formatShortIsoDate } from "@/i18n/format";
import { DEFAULT_LANGUAGE, type Language } from "@/i18n/languages";
import { apiErrorFromBody, apiFetch } from "@/lib/client-api";
import { markRouterCacheStale } from "@/lib/router-cache";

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

export type GreetingPeriod = "morning" | "afternoon" | "evening";

export function greetingForHour(hour: number): GreetingPeriod {
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

export function formatShortDate(isoDate: string, language: Language = DEFAULT_LANGUAGE): string {
  return formatShortIsoDate(language, isoDate);
}

export type TagOption = {
  id: string;
  name: string;
  color: string;
};

/**
 * Delegates regular JSON calls directly to `apiFetch`, falling back to `fetch(..., { keepalive: true })`
 * only for `pagehide` unload flushes (since `src/lib/client-api.ts` does not expose `keepalive`).
 */
export async function apiRequest<T>(
  path: string,
  init: { method: string; body: unknown; keepalive?: boolean; originPath?: string | null; forceRefresh?: boolean },
): Promise<T> {
  if (!init.keepalive) {
    return apiFetch<T>(path, {
      method: init.method,
      body: init.body,
      originPath: init.originPath,
      forceRefresh: init.forceRefresh,
    });
  }
  const originPath = init.originPath ?? (typeof window !== "undefined" ? window.location.pathname : null);
  const response = await fetch(path, {
    method: init.method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(init.body),
    keepalive: true,
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw apiErrorFromBody(failure, `Request failed (${response.status})`, response.status);
  }
  markRouterCacheStale(originPath, { forceImmediate: init.forceRefresh });
  return response.json();
}

/**
 * Registers a tag via POST /api/tags, ignoring only 409 Conflict (already exists).
 * Returns the created tag, null if 409/duplicate, or throws on unexpected server/network errors.
 */
export async function registerTag(name: string): Promise<TagOption | null> {
  const originPath = typeof window !== "undefined" ? window.location.pathname : null;
  const response = await fetch("/api/tags", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (response.status === 409) return null;
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw apiErrorFromBody(failure, `Could not register tag (${response.status})`, response.status);
  }
  markRouterCacheStale(originPath);
  return response.json();
}
