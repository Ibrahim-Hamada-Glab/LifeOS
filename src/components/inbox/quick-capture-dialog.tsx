"use client";

import { Inbox, Mic, MicOff, Send, X } from "lucide-react";
import { useCallback, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import { MAX_INBOX_CONTENT } from "@/lib/limits";
import { flyToInbox } from "@/lib/motion";
import { useSpeechCapture } from "./use-speech-capture";

export function QuickCaptureDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["inbox", "common"]);
  const fmt = useFormat();
  const { notify, adjustInboxCount } = useShell();
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [content, setContent] = useState("");
  const [source, setSource] = useState<"text" | "voice">("text");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const appendSpeech = useCallback((chunk: string) => {
    setSource("voice");
    setContent((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk).slice(0, MAX_INBOX_CONTENT));
  }, []);

  const speech = useSpeechCapture({
    defaultLang: fmt.language === "ar" ? "ar-SA" : "en-US",
    onTranscript: appendSpeech,
  });

  async function saveCapture() {
    const hasInterim = Boolean(speech.interimText.trim());
    const combined = (hasInterim ? `${content} ${speech.interimText}` : content).trim().slice(0, MAX_INBOX_CONTENT);
    if (!combined || saving) return;
    const effectiveSource: "text" | "voice" = hasInterim ? "voice" : source;
    if (hasInterim) {
      // Commit interim dictation into state before stopping so a failed save never loses it.
      setContent(combined);
      setSource("voice");
    }
    if (speech.listening) speech.stop({ commitInterim: false });

    setSaving(true);
    setError("");
    try {
      await apiFetch("/api/inbox", {
        method: "POST",
        body: { content: combined, source: effectiveSource },
        forceRefresh: true,
      });
      adjustInboxCount(1);
      notify(t("quickCapture.savedNotice"));
      if (inputRef.current) flyToInbox(combined, inputRef.current.getBoundingClientRect());
      onClose();
    } catch (cause) {
      setError(errorText(t, cause, t("quickCapture.saveError")));
      setSaving(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveCapture();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void saveCapture();
    }
  }

  const speechError =
    speech.errorKind === "denied"
      ? t("voice.denied")
      : speech.errorKind === "error"
        ? t("voice.error")
        : "";

  return (
    <Modal label={t("quickCapture.dialogLabel")} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Inbox className="size-4 text-accent-fg" aria-hidden="true" />
            <h2 className="text-base font-semibold">{t("quickCapture.heading")}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common:actions.close")}
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={inputId} className="sr-only">
            {t("quickCapture.inputLabel")}
          </label>
          <p id={hintId} className="text-xs text-muted">
            {t("quickCapture.hint")}
          </p>
          <textarea
            ref={inputRef}
            id={inputId}
            aria-describedby={hintId}
            rows={3}
            autoFocus
            dir="auto"
            maxLength={MAX_INBOX_CONTENT}
            value={content}
            onChange={(event) => {
              const next = event.target.value;
              setContent(next);
              if (!next.trim()) setSource("text");
            }}
            onKeyDown={handleKeyDown}
            placeholder={t("quickCapture.placeholder")}
            className="w-full resize-none rounded-xl border border-line bg-bg p-3 text-sm text-fg outline-none placeholder:text-muted focus:border-accent"
          />
          {speech.listening && (
            <p className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400">
              <span className="size-2 rounded-full bg-rose-500 motion-safe:animate-pulse" aria-hidden="true" />
              <span>{speech.interimText ? `${t("voice.listening")} ${speech.interimText}` : t("voice.listening")}</span>
            </p>
          )}
        </div>

        {(error || speechError) && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
            {error || speechError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5">
            {speech.supported ? (
              <>
                <button
                  type="button"
                  onClick={speech.toggle}
                  aria-pressed={speech.listening}
                  aria-label={speech.listening ? t("voice.stop") : t("voice.start")}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                    speech.listening
                      ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                      : "border-line bg-bg text-muted hover:border-accent hover:text-fg"
                  }`}
                >
                  {speech.listening ? (
                    <MicOff className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Mic className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{speech.listening ? t("voice.stop") : t("voice.start")}</span>
                </button>
                <button
                  type="button"
                  onClick={speech.toggleLanguage}
                  disabled={speech.listening}
                  aria-label={t("voice.languageAria")}
                  className="h-9 rounded-lg border border-line bg-bg px-2 text-xs font-semibold text-muted hover:border-accent hover:text-fg disabled:opacity-50"
                >
                  {speech.speechLang === "ar-SA" ? "AR" : "EN"}
                </button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                <MicOff className="size-3.5" aria-hidden="true" />
                <span>{t("voice.unsupported")}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg border border-line px-3.5 text-sm font-medium hover:border-accent"
            >
              {t("common:actions.cancel")}
            </button>
            <button
              type="submit"
              disabled={saving || (!content.trim() && !speech.interimText.trim())}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
            >
              <Send className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
              <span>{t("quickCapture.save")}</span>
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
