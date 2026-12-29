"use client";

import { useState } from "react";
import { useShell } from "@/components/shell/shell-context";
import { LANGUAGE_NAMES } from "@/i18n/languages";
import { loginLanguageCookie } from "@/i18n/login-language";
import { apiFetch } from "@/lib/client-api";

/** Names the other language in that language, so people who cannot read this page still find it. */
export function LanguageSwitch() {
  const { isGuest, settings } = useShell();
  const [busy, setBusy] = useState(false);
  const next = settings.language === "en" ? "ar" : "en";

  const switchLanguage = async () => {
    setBusy(true);
    document.cookie = loginLanguageCookie(next);
    if (isGuest) {
      // A guest who came back here sees their own saved language. If they have ended, the cookie is enough.
      await apiFetch("/api/settings", { method: "PATCH", body: { language: next } }).catch((cause) =>
        console.warn("Could not save the guest's language", cause),
      );
    }
    window.location.reload();
  };

  return (
    <button
      type="button"
      lang={next}
      disabled={busy}
      onClick={switchLanguage}
      className="mx-auto mt-4 block h-11 rounded-lg px-4 text-sm font-medium text-muted hover:text-fg disabled:opacity-60"
    >
      {LANGUAGE_NAMES[next]}
    </button>
  );
}
