"use client";

import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DIALOG_CARD, Modal } from "@/components/modal";
import { errorText } from "@/i18n/error-text";
import {
  MAX_BACKUP_REQUEST_BYTES,
  chunkBackupLessons,
  findDuplicateLessonSlug,
  utf8ByteLength,
} from "@/lib/backup-chunks";
import { APP_NAME } from "@/lib/brand";
import { ApiError, apiFetch } from "@/lib/client-api";
import { todayLocal } from "@/lib/date";

const BUTTON =
  "shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:bg-bg disabled:cursor-not-allowed disabled:opacity-60";
const DANGER_BUTTON =
  "shrink-0 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60";

type Pending = { kind: "import"; fileName: string; backup: unknown } | { kind: "clear" };

function Row({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="mt-1 text-sm text-muted">
          <bdi>{description}</bdi>
        </p>
      </div>
      {children}
    </div>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Keeps normal backups on a single atomic POST /api/backup request.
 * When large lessons push the JSON above Vercel's 4.5 MB cap, validates every lesson chunk first
 * (dry run), restores core tables with an empty lessons array, then uploads lesson chunks.
 */
async function uploadBackup(backup: unknown) {
  const rawBytes = utf8ByteLength(JSON.stringify(backup));
  const data = isRecord(backup) && isRecord(backup.data) ? backup.data : null;
  const lessons = data && Array.isArray(data.lessons) ? data.lessons : null;

  if (rawBytes <= MAX_BACKUP_REQUEST_BYTES || !lessons || lessons.length === 0) {
    await apiFetch("/api/backup", { method: "POST", body: backup });
    return;
  }

  if (findDuplicateLessonSlug(lessons) !== null) {
    throw new ApiError("The backup has duplicate lesson slugs", 400, "backupInvalid");
  }

  const chunks = chunkBackupLessons(lessons);
  for (const chunk of chunks) {
    await apiFetch("/api/backup/lessons?dryRun=1", { method: "POST", body: { lessons: chunk } });
  }
  await apiFetch("/api/backup", {
    method: "POST",
    body: { ...(backup as Record<string, unknown>), data: { ...data, lessons: [] } },
  });
  for (const chunk of chunks) {
    await apiFetch("/api/backup/lessons", { method: "POST", body: { lessons: chunk } });
  }
}

function downloadJson(value: unknown, fileName: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** Export, import and clear all data. */
export function BackupTab() {
  const { t } = useTranslation(["settings", "common", "errors"]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorText(t, cause, t("errors:unexpected")));
    } finally {
      setBusy(false);
    }
  }

  const exportData = () =>
    run(async () => downloadJson(await apiFetch("/api/backup"), `lifeos-backup-${todayLocal()}.json`));

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // Lets the same file be chosen again.
    if (!file) return;
    void run(async () => {
      const text = await file.text();
      try {
        setPending({ kind: "import", fileName: file.name, backup: JSON.parse(text) });
      } catch {
        setError(t("backup.invalidJsonFile", { fileName: file.name }));
      }
    });
  }

  function confirm(action: Pending) {
    setPending(null);
    void run(async () => {
      if (action.kind === "import") {
        await uploadBackup(action.backup);
      } else {
        await apiFetch("/api/backup", { method: "DELETE" });
      }
      window.location.reload(); // Every loaded view is now out of date.
    });
  }

  return (
    <div>
      <div className="divide-y divide-line px-1">
        <Row title={t("backup.exportTitle")} description={t("backup.exportDescription")}>
          <button type="button" className={BUTTON} disabled={busy} onClick={exportData}>
            {t("backup.exportAction")}
          </button>
        </Row>
        <Row title={t("backup.importTitle")} description={t("backup.importDescription", { app: APP_NAME })}>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            aria-label={t("backup.fileInputAria")}
            className="hidden"
            onChange={chooseFile}
          />
          <button type="button" className={BUTTON} disabled={busy} onClick={() => fileInput.current?.click()}>
            {t("backup.importAction")}
          </button>
        </Row>
        <Row title={t("backup.clearTitle")} description={t("backup.clearDescription")}>
          <button type="button" className={DANGER_BUTTON} disabled={busy} onClick={() => setPending({ kind: "clear" })}>
            {t("backup.clearAction")}
          </button>
        </Row>
      </div>

      {error && (
        <p role="alert" className="mt-2 px-1 text-sm whitespace-pre-wrap text-red-700 dark:text-red-400">
          <bdi>{error}</bdi>
        </p>
      )}

      {pending && (
        <Modal
          label={pending.kind === "import" ? t("backup.confirmReplaceTitle") : t("backup.confirmClearTitle")}
          className={`${DIALOG_CARD} p-5`}
          onClose={() => setPending(null)}
        >
          <h2 className="text-base font-semibold">
            {pending.kind === "import" ? t("backup.confirmReplaceTitle") : t("backup.confirmClearTitle")}
          </h2>
          <p className="mt-2 text-sm break-words text-muted">
            <bdi>
              {pending.kind === "import"
                ? t("backup.confirmReplaceBody", { app: APP_NAME, fileName: pending.fileName })
                : t("backup.confirmClearBody")}
            </bdi>
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className={BUTTON} onClick={() => setPending(null)}>
              {t("common:actions.cancel")}
            </button>
            <button type="button" className={DANGER_BUTTON} onClick={() => confirm(pending)}>
              {pending.kind === "import" ? t("backup.replaceAction") : t("backup.clearAction")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
