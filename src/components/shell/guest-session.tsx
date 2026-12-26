"use client";

import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { clearStoredFocusSession } from "@/components/focus/focus-context";
import { APP_NAME } from "@/lib/brand";
import { ApiError, apiFetch } from "@/lib/client-api";

const HEARTBEAT_MS = 60_000;

/** Tells the server while a guest's tab is open and when it closes, so the guest's data can be removed. */
export function GuestSession() {
  const { t } = useTranslation("shell");

  useEffect(() => {
    const keep = async () => {
      try {
        await apiFetch("/api/auth/guest/heartbeat", { method: "POST" });
      } catch (error) {
        // Other failures, such as a lost connection, are tried again by the next heartbeat.
        if (error instanceof ApiError && error.status === 401) {
          clearStoredFocusSession();
          window.location.assign("/login?guest=ended");
        }
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void keep();
    };
    const close = () => navigator.sendBeacon("/api/auth/guest/close");

    void keep();
    const timer = setInterval(keep, HEARTBEAT_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", keep);
    window.addEventListener("pagehide", close);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", keep);
      window.removeEventListener("pagehide", close);
    };
  }, []);

  return (
    <p className="shrink-0 border-b border-line bg-indigo-500/10 px-4 py-1.5 text-center text-xs text-muted">
      {t("guestBanner", { app: APP_NAME })}
    </p>
  );
}
