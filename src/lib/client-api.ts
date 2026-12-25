/** The server answered with an error. Its message is safe to show. */
export class ApiError extends Error {}

/** Calls the local API and returns its JSON, or undefined for an empty 204 response. */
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
    throw new ApiError(failure?.error ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
