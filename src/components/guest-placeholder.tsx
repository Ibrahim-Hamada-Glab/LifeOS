"use client";

import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

/** Shown in place of a feature that only the owner can use. */
export function GuestPlaceholder({ feature }: { feature: string }) {
  const { t } = useTranslation("shell");
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Lock className="size-6 text-muted" aria-hidden="true" />
      <p className="text-sm font-medium">{t("guestUnavailable", { feature })}</p>
      <p className="text-sm text-muted">{t("guestAvailableHint")}</p>
    </div>
  );
}
