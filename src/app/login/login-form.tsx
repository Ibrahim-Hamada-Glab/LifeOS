"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { LifeOSMark, ThinkingMark } from "@/components/logo";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { LANGUAGE_NAMES, otherLanguage } from "@/i18n/languages";
import { loginLanguageCookie } from "@/i18n/login-language";
import { APP_NAME } from "@/lib/brand";
import { ApiError, apiFetch } from "@/lib/client-api";
import { safeNextPath } from "@/lib/next-path";

/** Shorter waits keep the still logo, so it does not flicker. */
const SPINNER_DELAY_MS = 200;
const MARK_CLASS = "h-14 text-accent";

type Pending = "login" | "guest" | "language";

/** The logo, which draws itself while the card waits for the server. */
function WaitingMark({ waiting }: { waiting: boolean }) {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setIsSlow(true), SPINNER_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [waiting]);
  return waiting && isSlow ? <ThinkingMark className={MARK_CLASS} /> : <LifeOSMark className={MARK_CLASS} />;
}

export function LoginForm({ canUseGuest, guestEnded }: { canUseGuest: boolean; guestEnded: boolean }) {
  const { t } = useTranslation("login");
  const { isGuest, settings } = useShell();
  const [failure, setFailure] = useState<{ action: Pending; text: string } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const busy = pending !== null;
  /** Only a failed login is about the password. */
  const passwordFailed = failure?.action === "login";
  const nextLanguage = otherLanguage(settings.language);

  /** Every action ends by leaving or reloading the page, so the card stays busy unless the action fails. */
  const run = async (action: Pending, work: () => Promise<void>) => {
    setPending(action);
    setFailure(null);
    try {
      await work();
    } catch (cause) {
      setFailure({ action, text: errorText(t, cause, t("unreachable", { app: APP_NAME })) });
      setPending(null);
    }
  };

  const logIn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    void run("login", async () => {
      await apiFetch("/api/auth/login", { method: "POST", body: { password } });
      // A full page load, so nothing from before the login stays cached.
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.assign(safeNextPath(next, window.location.origin));
    });
  };

  const continueAsGuest = () =>
    run("guest", async () => {
      await apiFetch("/api/auth/guest", { method: "POST", body: {} });
      window.location.assign("/");
    });

  const switchLanguage = () =>
    run("language", async () => {
      if (isGuest) {
        // A guest who came back here sees their own saved language. For one who has ended (401), the cookie is enough.
        await apiFetch("/api/settings", { method: "PATCH", body: { language: nextLanguage } }).catch((cause) => {
          if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
        });
      }
      document.cookie = loginLanguageCookie(nextLanguage);
      window.location.reload();
    });

  return (
    <div aria-busy={busy}>
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <WaitingMark waiting={busy} />
        <h1 className="text-xl font-semibold tracking-tight">{t("heading", { app: APP_NAME })}</h1>
      </div>
      {guestEnded && (
        <p role="status" className="mb-4 text-center text-sm text-muted">
          {t("guestEnded")}
        </p>
      )}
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
            aria-invalid={passwordFailed || undefined}
            aria-describedby={passwordFailed ? "login-error" : undefined}
            className="h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm"
          />
        </div>
        {failure && (
          <p id="login-error" role="alert" className="text-sm text-red-700 dark:text-red-400">
            <bdi>{failure.text}</bdi>
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="h-10 w-full rounded-lg bg-accent text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
        >
          {pending === "login" ? t("loggingIn") : t("submit")}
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
      {/* Named in the other language, so people who cannot read this page still find it. */}
      <button
        type="button"
        lang={nextLanguage}
        disabled={busy}
        onClick={switchLanguage}
        className="mx-auto mt-4 block h-11 rounded-lg px-4 text-sm font-medium text-muted hover:text-fg disabled:opacity-60"
      >
        {LANGUAGE_NAMES[nextLanguage]}
      </button>
    </div>
  );
}
