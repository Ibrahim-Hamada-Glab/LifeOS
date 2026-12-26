"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type SpeechLang = "en-US" | "ar-SA";
export type SpeechErrorKind = "denied" | "error" | null;

export type SpeechRecognitionResultItem = {
  isFinal: boolean;
  0: { transcript: string };
};

export type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultItem>;
};

export type SpeechRecognitionErrorEventLike = {
  error: string;
};

export type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export type SpeechControllerCallbacks = {
  onListeningChange: (listening: boolean) => void;
  onInterimChange: (text: string) => void;
  onFinalTranscript: (chunk: string) => void;
  onErrorChange: (error: SpeechErrorKind) => void;
};

function detachAndAbort(recognition: SpeechRecognitionLike | null): void {
  if (!recognition) return;
  recognition.onresult = null;
  recognition.onerror = null;
  recognition.onend = null;
  try {
    recognition.abort();
  } catch {
    // Ignore if already stopped or aborted
  }
}

/**
 * Pure controller encapsulating SpeechRecognition lifecycle.
 * Detaches event handlers on stop/restart and guards every callback against stale instances.
 */
export function createSpeechController(
  getCtor: () => SpeechRecognitionCtor | null,
  callbacks: SpeechControllerCallbacks,
) {
  let active: SpeechRecognitionLike | null = null;
  let pendingInterim = "";

  function stop(options: { commitInterim?: boolean } = {}): void {
    const prev = active;
    const toCommit = options.commitInterim !== false ? pendingInterim.trim() : "";
    active = null;
    pendingInterim = "";
    detachAndAbort(prev);
    callbacks.onListeningChange(false);
    callbacks.onInterimChange("");
    if (toCommit) {
      callbacks.onFinalTranscript(toCommit);
    }
  }

  function start(lang: SpeechLang): boolean {
    const Ctor = getCtor();
    if (!Ctor) return false;

    const prev = active;
    active = null;
    pendingInterim = "";
    detachAndAbort(prev);

    callbacks.onErrorChange(null);
    callbacks.onInterimChange("");

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      if (active !== recognition) return;
      let finalChunk = "";
      let interimChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? "";
        if (result.isFinal) finalChunk += text;
        else interimChunk += text;
      }
      pendingInterim = interimChunk.trim();
      callbacks.onInterimChange(pendingInterim);
      if (finalChunk.trim()) {
        callbacks.onFinalTranscript(finalChunk.trim());
      }
    };

    recognition.onerror = (event) => {
      if (active !== recognition) return;
      if (event.error === "aborted") return;
      active = null;
      pendingInterim = "";
      detachAndAbort(recognition);
      callbacks.onListeningChange(false);
      callbacks.onInterimChange("");
      callbacks.onErrorChange(
        event.error === "not-allowed" || event.error === "service-not-allowed" ? "denied" : "error",
      );
    };

    recognition.onend = () => {
      if (active !== recognition) return;
      const toCommit = pendingInterim.trim();
      active = null;
      pendingInterim = "";
      callbacks.onListeningChange(false);
      callbacks.onInterimChange("");
      if (toCommit) {
        callbacks.onFinalTranscript(toCommit);
      }
    };

    active = recognition;
    try {
      recognition.start();
      callbacks.onListeningChange(true);
      return true;
    } catch {
      if (active === recognition) active = null;
      pendingInterim = "";
      detachAndAbort(recognition);
      callbacks.onListeningChange(false);
      callbacks.onErrorChange("error");
      return false;
    }
  }

  return {
    start,
    stop,
    isActive: () => active !== null,
  };
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function useSpeechCapture({
  defaultLang,
  onTranscript,
}: {
  defaultLang: SpeechLang;
  onTranscript: (finalChunk: string) => void;
}) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechLang, setSpeechLang] = useState<SpeechLang>(defaultLang);
  const [interimText, setInterimText] = useState("");
  const [errorKind, setErrorKind] = useState<SpeechErrorKind>(null);

  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const controllerRef = useRef<ReturnType<typeof createSpeechController> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createSpeechController(getSpeechRecognitionCtor, {
      onListeningChange: setListening,
      onInterimChange: setInterimText,
      onFinalTranscript: (chunk) => onTranscriptRef.current(chunk),
      onErrorChange: setErrorKind,
    });
  }

  useEffect(() => {
    setSupported(Boolean(getSpeechRecognitionCtor()));
  }, []);

  useEffect(() => {
    setSpeechLang(defaultLang);
  }, [defaultLang]);

  useEffect(() => {
    const controller = controllerRef.current;
    return () => {
      controller?.stop({ commitInterim: false });
    };
  }, []);

  const stop = useCallback((options?: { commitInterim?: boolean }) => {
    controllerRef.current?.stop(options);
  }, []);

  const start = useCallback(() => {
    controllerRef.current?.start(speechLang);
  }, [speechLang]);

  const toggle = useCallback(() => {
    if (listening) stop();
    else start();
  }, [listening, start, stop]);

  const toggleLanguage = useCallback(() => {
    setSpeechLang((current) => (current === "ar-SA" ? "en-US" : "ar-SA"));
  }, []);

  return {
    supported,
    listening,
    speechLang,
    interimText,
    errorKind,
    start,
    stop,
    toggle,
    toggleLanguage,
  };
}
