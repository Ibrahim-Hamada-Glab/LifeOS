"use client";

import { useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { SHORTCUTS } from "@/lib/shortcuts";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["shell", "common"]);
  return (
    <Modal label={t("keyboardShortcuts")} onClose={onClose}>
      <div className="p-5">
        <h2 className="mb-3 text-lg font-semibold">{t("keyboardShortcuts")}</h2>
        <dl className="divide-y divide-line">
          {SHORTCUTS.map(({ action, keys, labelKey }) => (
            <div key={action} className="flex items-center justify-between gap-4 py-2.5 text-sm">
              <dt>{t(labelKey)}</dt>
              <dd dir="ltr" className="flex shrink-0 gap-1">
                {keys.map((key) => (
                  <kbd key={key} className="rounded border border-line bg-bg px-2 py-0.5 font-sans text-xs text-muted">
                    {key}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <button
          type="button"
          onClick={onClose}
          className="mt-4 h-9 rounded-lg border border-line px-4 text-sm font-medium hover:border-accent"
        >
          {t("common:actions.close")}
        </button>
      </div>
    </Modal>
  );
}
