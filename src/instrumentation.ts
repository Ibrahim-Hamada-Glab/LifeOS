/**
 * Wires the per-request AsyncLocalStorage timezone reader at Next.js server startup while keeping
 * the Node.js server runtime itself in UTC (each browser request supplies its own IANA timezone via cookie).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "edge") {
    await import("@/lib/timezone");
  }
}
