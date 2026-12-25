"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type SpeechLang = "en-US" | "ar-SA";
export type SpeechErrorKind = "denied" | "error" | null;

type SpeechRecognitionResultItem = {
  isFinal: boolean;
  0: { transcript: string };
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultItem>;
};

type SpeechRecognitionErrorEventLike = {
  error: string;
};

type SpeechRecognitionLike = {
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

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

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

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  useEffect(() => {
    setSupported(Boolean(getSpeechRecognitionCtor()));
  }, []);

  useEffect(() => {
    setSpeechLang(defaultLang);
  }, [defaultLang]);

  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore if already stopped
    }
    recognitionRef.current = null;
    setListening(false);
    setInterimText("");
  }, []);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ignore cleanup errors
      }
      recognitionRef.current = null;
    };
  }, []);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    setErrorKind(null);
    setInterimText("");

    try {
      recognitionRef.current?.abort();
    } catch {
      // Ignore
    }

    const recognition = new Ctor();
    recognition.lang = speechLang;
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let finalChunk = "";
      let interimChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? "";
        if (result.isFinal) finalChunk += text;
        else interimChunk += text;
      }
      setInterimText(interimChunk.trim());
      if (finalChunk.trim()) {
        onTranscriptRef.current(finalChunk.trim());
      }
    };

    recognition.onerror = (event) => {
      if (event.error === "aborted") return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setErrorKind("denied");
      } else {
        setErrorKind("error");
      }
      setListening(false);
      setInterimText("");
      recognitionRef.current = null;
    };

    recognition.onend = () => {
      setListening(false);
      setInterimText("");
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setErrorKind("error");
    }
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
