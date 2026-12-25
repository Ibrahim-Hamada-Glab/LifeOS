import { MAX_LIST_LIMIT } from "./limits";

/** The server answered with an error. Its message is safe to show. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Calls the LifeOS API and returns its JSON, or undefined for an empty 204 response. */
export async function apiFetch<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const response = await fetch(
    path,
    init && {
      method: init.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(init.body),
    },
  );
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new ApiError(failure?.error ?? `Request failed (${response.status})`, response.status);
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
