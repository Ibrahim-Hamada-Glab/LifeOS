const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True when a Host header names this computer, on any port. */
export function isLocalHost(host: string | null): boolean {
  if (!host || !URL.canParse(`http://${host}`)) return false;
  return LOCAL_HOSTNAMES.has(new URL(`http://${host}`).hostname);
}
