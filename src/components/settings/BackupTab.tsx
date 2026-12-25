"use client";

import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { DIALOG_CARD, Modal } from "@/components/modal";
import { apiFetch } from "@/lib/client-api";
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
      setError(cause instanceof Error ? cause.message : "Something went wrong");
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
        throw new Error(`${file.name} is not a valid JSON file`);
      }
    });
  }

  function confirm(action: Pending) {
    setPending(null);
    void run(async () => {
      const init =
        action.kind === "import" ? { method: "POST", body: action.backup } : { method: "DELETE" };
      await apiFetch("/api/backup", init);
      window.location.reload(); // Every loaded view is now out of date.
    });
  }

  return (
    <div>
      <div className="divide-y divide-line px-1">
        <Row
          title="Export all data"
          description="Download everything except AI settings and API keys as one JSON file. It includes your chats, so keep it private."
        >
          <button type="button" className={BUTTON} disabled={busy} onClick={exportData}>
            Export JSON
          </button>
        </Row>
        <Row title="Import data" description="Restore a LifeOS export. It replaces everything you have now except your AI settings.">
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            aria-label="Backup file"
            className="hidden"
            onChange={chooseFile}
          />
          <button type="button" className={BUTTON} disabled={busy} onClick={() => fileInput.current?.click()}>
            Import JSON
          </button>
        </Row>
        <Row title="Clear all data" description="Delete all content, settings and saved API keys. Export a backup first.">
          <button type="button" className={DANGER_BUTTON} disabled={busy} onClick={() => setPending({ kind: "clear" })}>
            Clear all data
          </button>
        </Row>
      </div>

      {error && (
        <p role="alert" className="mt-2 px-1 text-sm whitespace-pre-wrap text-red-600 dark:text-red-400">
          <bdi>{error}</bdi>
        </p>
      )}

      {pending && (
        <Modal
          label={pending.kind === "import" ? "Replace all data?" : "Clear all data?"}
          className={`${DIALOG_CARD} p-5`}
          onClose={() => setPending(null)}
        >
          <h2 className="text-base font-semibold">
            {pending.kind === "import" ? "Replace all data?" : "Clear all data?"}
          </h2>
          <p className="mt-2 text-sm break-words text-muted">
            <bdi>
              {pending.kind === "import"
                ? `Everything in LifeOS except your AI settings will be replaced with ${pending.fileName}.`
                : "All notes, tasks, projects, habits, journal entries, tags, chats, settings and saved API keys will be deleted."}{" "}
              This cannot be undone.
            </bdi>
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className={BUTTON} onClick={() => setPending(null)}>
              Cancel
            </button>
            <button type="button" className={DANGER_BUTTON} onClick={() => confirm(pending)}>
              {pending.kind === "import" ? "Replace data" : "Clear all data"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
