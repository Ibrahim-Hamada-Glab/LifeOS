/** Calls the local API and returns its JSON. Throws with the server's message on failure. */
export async function apiFetch<T>(path: string, init?: { method: string; body: unknown }): Promise<T> {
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
    throw new Error(failure?.error ?? `Request failed (${response.status})`);
  }
  return response.json();
}
