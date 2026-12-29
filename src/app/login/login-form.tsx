"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/i18n/error-text";
import { APP_NAME } from "@/lib/brand";
import { apiFetch } from "@/lib/client-api";
import { safeNextPath } from "@/lib/next-path";

export function LoginForm({ canUseGuest }: { canUseGuest: boolean }) {
  const { t } = useTranslation("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const logIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/auth/login", { method: "POST", body: { password } });
      // A full page load, so nothing from before the login stays cached.
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.assign(safeNextPath(next, window.location.origin));
    } catch (cause) {
      setError(errorText(t, cause, t("unreachable", { app: APP_NAME })));
      setBusy(false);
    }
  };

  const continueAsGuest = async () => {
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/auth/guest", { method: "POST", body: {} });
      window.location.assign("/");
    } catch (cause) {
      setError(errorText(t, cause, t("unreachable", { app: APP_NAME })));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={logIn} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="password" className="block text-sm font-medium">
          {t("password")}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "login-error" : undefined}
          className="h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm"
        />
      </div>
      {error && (
        <p id="login-error" role="alert" className="text-sm text-red-700 dark:text-red-400">
          <bdi>{error}</bdi>
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="h-10 w-full rounded-lg bg-accent text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
      >
        {busy ? t("loggingIn") : t("submit")}
      </button>
      {canUseGuest && (
        <div className="space-y-2 border-t border-line pt-4 text-center">
          <button
            type="button"
            disabled={busy}
            onClick={continueAsGuest}
            className="h-10 w-full rounded-lg border border-line text-sm font-medium hover:border-accent disabled:opacity-60"
          >
            {t("continueAsGuest")}
          </button>
          <p className="text-xs text-muted">{t("guestHint")}</p>
        </div>
      )}
    </form>
  );
}
