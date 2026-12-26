import { describe, expect, it, vi } from "vitest";
import {
  computeFocusDurationMinutes,
  formatClock,
  hydrateStoredFocusSession,
  serializeFocusSession,
  type ActiveFocusSession,
} from "@/components/focus/focus-state";
import { formatFocusDuration } from "@/components/focus/format-duration";
import {
  createSpeechController,
  type SpeechErrorKind,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
} from "@/components/inbox/use-speech-capture";
import ar from "@/i18n/ar";
import { createI18n } from "@/i18n/create-i18n";
import en from "@/i18n/en";

describe("formatFocusDuration & formatClock", () => {
  const enI18n = createI18n("en", en);
  const arI18n = createI18n("ar", ar);

  it("formats minutes, exact hours, and mixed hours/minutes in English and Arabic", () => {
    expect(formatFocusDuration(enI18n.t, 0)).toBe("0m");
    expect(formatFocusDuration(enI18n.t, -5)).toBe("0m");
    expect(formatFocusDuration(enI18n.t, 25)).toBe("25m");
    expect(formatFocusDuration(enI18n.t, 60)).toBe("1h");
    expect(formatFocusDuration(enI18n.t, 75)).toBe("1h 15m");

    expect(formatFocusDuration(arI18n.t, 0)).toBe("0 د");
    expect(formatFocusDuration(arI18n.t, 50)).toBe("50 د");
    expect(formatFocusDuration(arI18n.t, 120)).toBe("2 س");
    expect(formatFocusDuration(arI18n.t, 95)).toBe("1 س 35 د");
  });

  it("formats MM:SS clocks safely even for NaN or negative values", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(5)).toBe("00:05");
    expect(formatClock(65)).toBe("01:05");
    expect(formatClock(1500)).toBe("25:00");
    expect(formatClock(-10)).toBe("00:00");
    expect(formatClock(Number.NaN)).toBe("00:00");
  });

  it("computes duration minutes for natural and early completion with a 1-minute floor", () => {
    expect(computeFocusDurationMinutes(1500, 0, false)).toBe(25);
    expect(computeFocusDurationMinutes(60, 0, false)).toBe(1);
    expect(computeFocusDurationMinutes(1500, 1490, true)).toBe(1);
    expect(computeFocusDurationMinutes(1500, 920, true)).toBe(10);
  });
});

describe("hydrateStoredFocusSession", () => {
  const baseSession: ActiveFocusSession = {
    instanceId: 1,
    taskId: "task-1",
    taskTitle: "Write docs",
    preset: "focus",
    mode: "focus",
    totalSeconds: 1500,
    remainingSeconds: 1200,
    running: true,
    startedAt: "2026-06-15T10:00:00.000Z",
    endsAtMs: 1_700_000_000_000 + 1_200_000,
  };

  it("hydrates a valid running session for the matching tenant scope", () => {
    const raw = serializeFocusSession("owner", baseSession);
    const result = hydrateStoredFocusSession(raw, "owner", 1_700_000_000_000 + 600_000, 42);
    expect(result.invalidOrMismatched).toBe(false);
    expect(result.expiredOnLoad).toBe(false);
    expect(result.session).toMatchObject({
      instanceId: 42,
      taskId: "task-1",
      taskTitle: "Write docs",
      running: true,
      remainingSeconds: 600,
    });
  });

  it("flags expiredOnLoad when a running timer finished across a page reload", () => {
    const raw = serializeFocusSession("owner", baseSession);
    const result = hydrateStoredFocusSession(raw, "owner", baseSession.endsAtMs! + 5_000, 7);
    expect(result.invalidOrMismatched).toBe(false);
    expect(result.expiredOnLoad).toBe(true);
    expect(result.session).toMatchObject({
      instanceId: 7,
      running: false,
      remainingSeconds: 0,
      endsAtMs: null,
    });
  });

  it("rejects sessions from another tenant scope and skips hydration when unauthenticated", () => {
    const raw = serializeFocusSession("owner", baseSession);

    const guestView = hydrateStoredFocusSession(raw, "guest:abc", 1_700_000_000_000, 2);
    expect(guestView).toEqual({ session: null, expiredOnLoad: false, invalidOrMismatched: true });

    const loginView = hydrateStoredFocusSession(raw, null, 1_700_000_000_000, 3);
    expect(loginView).toEqual({ session: null, expiredOnLoad: false, invalidOrMismatched: false });
  });

  it("discards corrupt JSON or non-numeric paused remainingSeconds instead of producing NaN", () => {
    expect(hydrateStoredFocusSession("{broken", "owner", 0, 1).invalidOrMismatched).toBe(true);

    const badPaused = JSON.stringify({
      scope: "owner",
      session: { ...baseSession, running: false, endsAtMs: null, remainingSeconds: "not-a-number" },
    });
    const res = hydrateStoredFocusSession(badPaused, "owner", 0, 1);
    expect(res).toEqual({ session: null, expiredOnLoad: false, invalidOrMismatched: true });
  });
});

describe("createSpeechController", () => {
  class FakeRecognition implements SpeechRecognitionLike {
    static instances: FakeRecognition[] = [];
    lang = "";
    continuous = false;
    interimResults = false;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
    onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
    onend: (() => void) | null = null;
    aborted = false;
    started = false;

    constructor() {
      FakeRecognition.instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.aborted = true;
    }
  }

  function setup() {
    FakeRecognition.instances = [];
    let listening = false;
    let interim = "";
    let error: SpeechErrorKind = null;
    const finals: string[] = [];

    const controller = createSpeechController(() => FakeRecognition, {
      onListeningChange: (v) => (listening = v),
      onInterimChange: (v) => (interim = v),
      onFinalTranscript: (v) => finals.push(v),
      onErrorChange: (v) => (error = v),
    });

    return {
      controller,
      getState: () => ({ listening, interim, error, finals }),
    };
  }

  it("commits pending interim speech on manual stop or onend, while commitInterim: false discards it cleanly", () => {
    const { controller, getState } = setup();
    expect(controller.start("ar-SA")).toBe(true);
    const first = FakeRecognition.instances[0];
    expect(first.lang).toBe("ar-SA");
    expect(getState().listening).toBe(true);

    const savedOnResult = first.onresult;
    savedOnResult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: "مرحبا" } }],
    });
    expect(getState().interim).toBe("مرحبا");

    // Manual Stop commits unfinalized interim speech so clicking "Stop voice" never loses words.
    controller.stop();
    expect(first.aborted).toBe(true);
    expect(first.onresult).toBeNull();
    expect(first.onend).toBeNull();
    expect(getState().listening).toBe(false);
    expect(getState().interim).toBe("");
    expect(getState().finals).toEqual(["مرحبا"]);

    // Even if a stale cached callback fires asynchronously after stop, it is ignored.
    savedOnResult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "stale text" } }],
    });
    expect(getState().finals).toEqual(["مرحبا"]);

    // Stopping with commitInterim: false (e.g., submitCapture already folded interimText or unmount) does not double-commit.
    controller.start("en-US");
    const second = FakeRecognition.instances[1];
    second.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: "already folded" } }],
    });
    controller.stop({ commitInterim: false });
    expect(getState().finals).toEqual(["مرحبا"]);

    // Browser-initiated onend with pending interim commits the unspoken remainder.
    controller.start("en-US");
    const third = FakeRecognition.instances[2];
    third.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: "tail phrase" } }],
    });
    third.onend?.();
    expect(getState().finals).toEqual(["مرحبا", "tail phrase"]);
  });

  it("ignores stale onend events from an older instance after a rapid restart", () => {
    const { controller, getState } = setup();
    controller.start("en-US");
    const first = FakeRecognition.instances[0];
    const staleOnEnd = first.onend;

    controller.stop();
    controller.start("en-US");
    const second = FakeRecognition.instances[1];
    expect(getState().listening).toBe(true);
    expect(controller.isActive()).toBe(true);

    // Fire the old instance's cached onend handler; second instance must stay active.
    staleOnEnd?.();
    expect(getState().listening).toBe(true);
    expect(controller.isActive()).toBe(true);

    // Real onend on second instance stops cleanly.
    second.onend?.();
    expect(getState().listening).toBe(false);
    expect(controller.isActive()).toBe(false);
  });

  it("maps permission denial to 'denied' and handles unsupported browsers gracefully", () => {
    const { controller, getState } = setup();
    controller.start("en-US");
    FakeRecognition.instances[0].onerror?.({ error: "not-allowed" });
    expect(getState().error).toBe("denied");
    expect(getState().listening).toBe(false);

    const unsupported = createSpeechController(() => null, {
      onListeningChange: vi.fn(),
      onInterimChange: vi.fn(),
      onFinalTranscript: vi.fn(),
      onErrorChange: vi.fn(),
    });
    expect(unsupported.start("en-US")).toBe(false);
  });
});
