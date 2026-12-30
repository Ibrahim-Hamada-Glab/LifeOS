import { MAX_LIST_LIMIT } from "./limits";
import { markRouterCacheStale } from "./router-cache";

/** The server answered with an error. Its message is safe to show. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly params?: Record<string, string | number>,
  ) {
    super(message);
  }
}

export function apiErrorFromBody(failure: unknown, fallbackMessage: string, status: number): ApiError {
  const body = failure && typeof failure === "object" ? (failure as Record<string, unknown>) : null;
  const message = typeof body?.error === "string" ? body.error : fallbackMessage;
  const code = typeof body?.code === "string" ? body.code : undefined;
  const params =
    body?.params && typeof body.params === "object" && !Array.isArray(body.params)
      ? (body.params as Record<string, string | number>)
      : undefined;
  return new ApiError(message, status, code, params);
}

export type ApiFetchInit = {
  method: string;
  /** Sent as JSON, except FormData, which is sent as is. */
  body?: unknown;
  signal?: AbortSignal;
  originPath?: string | null;
  forceRefresh?: boolean;
};

/** Calls the LifeOS API and returns its JSON, or undefined for an empty 204 response. */
export async function apiFetch<T>(path: string, init?: ApiFetchInit): Promise<T> {
  const method = init?.method.toUpperCase();
  const isMutation = Boolean(
    method && method !== "GET" && method !== "HEAD" && !path.startsWith("/api/auth/"),
  );
  const originPath = isMutation
    ? (init?.originPath ?? (typeof window !== "undefined" ? window.location.pathname : null))
    : null;
  const form = init?.body instanceof FormData ? init.body : undefined;
  const hasJson = init !== undefined && init.body !== undefined && !form;

  const response = await fetch(
    path,
    init && {
      method: init.method,
      headers: hasJson ? { "Content-Type": "application/json" } : undefined,
      body: hasJson ? JSON.stringify(init.body) : form,
      signal: init.signal,
    },
  );
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw apiErrorFromBody(failure, `Request failed (${response.status})`, response.status);
  }
  if (isMutation) {
    markRouterCacheStale(originPath, { forceImmediate: init?.forceRefresh });
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

/**
 * Reads every row of a list API, page by page, because one request returns at most MAX_LIST_LIMIT rows.
 * A row that moves to a later page between requests is returned once, with its newest values.
 */
export async function fetchAll<T extends { id: string }>(path: string, filter: Record<string, string> = {}): Promise<T[]> {
  const rows = new Map<string, T>();
  for (let offset = 0; ; offset += MAX_LIST_LIMIT) {
    const paging = { limit: String(MAX_LIST_LIMIT), offset: String(offset) };
    const page = await apiFetch<T[]>(`${path}?${new URLSearchParams({ ...filter, ...paging })}`);
    for (const row of page) {
      rows.delete(row.id);
      rows.set(row.id, row);
    }
    if (page.length < MAX_LIST_LIMIT) return [...rows.values()];
  }
}
