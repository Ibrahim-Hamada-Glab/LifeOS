"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { parseTimeZone, TIMEZONE_COOKIE } from "@/lib/date";

const COOKIE_MAX_AGE_SECONDS = 31_536_000; // 1 year
const SYNC_STORAGE_KEY = "lifeos.tz.synced";

/** Reads a named cookie value from `document.cookie`, returning null if absent. */
export function readCookieValue(cookieString: string, name: string): string | null {
  if (!cookieString) return null;
  for (const part of cookieString.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    if (part.slice(0, eqIndex).trim() === name) {
      return part.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

/** Builds a safe first-party Set-Cookie string for the browser's IANA timezone. */
export function buildTimezoneCookie(timeZone: string, isHttps: boolean): string {
  const secure = isHttps ? "; Secure" : "";
  return `${TIMEZONE_COOKIE}=${encodeURIComponent(timeZone)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

/**
 * Decides whether the client should trigger a single `router.refresh()` after syncing `lifeos_tz`.
 * Requires the cookie to actually persist and guards against repeated refresh loops.
 */
export function shouldRefreshForTimezone(
  browserTz: string | null,
  serverTz: string,
  persistedCookieTz: string | null,
  lastSyncedTransition: string | null,
): boolean {
  if (!browserTz || browserTz === serverTz) return false;
  if (persistedCookieTz !== browserTz) return false;
  return lastSyncedTransition !== `${serverTz}->${browserTz}`;
}

/**
 * Automatically detects the browser's IANA timezone, stores it in the `lifeos_tz` cookie,
 * and triggers one silent SSR refresh if the server rendered with a different timezone.
 */
export function TimezoneSync({ serverTimeZone }: { serverTimeZone: string }) {
  const router = useRouter();
  const lastSyncedRef = useRef<string | null>(null);

  useEffect(() => {
    const sync = () => {
      let rawBrowserTz: string | undefined;
      try {
        rawBrowserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      } catch {
        return;
      }
      const browserTz = parseTimeZone(rawBrowserTz);
      if (!browserTz) return;

      const currentCookieTz = parseTimeZone(readCookieValue(document.cookie, TIMEZONE_COOKIE) ?? "");
      if (currentCookieTz !== browserTz) {
        document.cookie = buildTimezoneCookie(browserTz, window.location.protocol === "https:");
      }

      const persistedCookieTz = parseTimeZone(readCookieValue(document.cookie, TIMEZONE_COOKIE) ?? "");
      let storedTransition: string | null = lastSyncedRef.current;
      try {
        storedTransition = storedTransition ?? sessionStorage.getItem(SYNC_STORAGE_KEY);
      } catch {
        // Ignore restricted sessionStorage contexts.
      }

      if (shouldRefreshForTimezone(browserTz, serverTimeZone, persistedCookieTz, storedTransition)) {
        const transition = `${serverTimeZone}->${browserTz}`;
        lastSyncedRef.current = transition;
        try {
          sessionStorage.setItem(SYNC_STORAGE_KEY, transition);
        } catch {
          // Non-fatal
        }
        router.refresh();
      } else if (browserTz === serverTimeZone) {
        lastSyncedRef.current = null;
        try {
          sessionStorage.removeItem(SYNC_STORAGE_KEY);
        } catch {
          // Non-fatal
        }
      }
    };

    sync();
    const onVisibility = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [serverTimeZone, router]);

  return null;
}
