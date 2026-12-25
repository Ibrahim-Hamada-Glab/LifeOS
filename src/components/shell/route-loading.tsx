"use client";

import { useEffect, useRef, useState } from "react";

type StatusListener = (loading: boolean) => void;

let activeLoaders = 0;
const listeners = new Set<StatusListener>();

function notifyListeners() {
  const isLoading = activeLoaders > 0;
  for (const listener of listeners) listener(isLoading);
}

/**
 * Persistent visually-hidden live region kept mounted in AppShell so screen readers
 * reliably announce route loading changes (including repeated navigations in VoiceOver).
 */
export function RouteLoadingRegion() {
  const [message, setMessage] = useState("");
  const lastMessageRef = useRef("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const onLoadingChange: StatusListener = (loading) => {
      clearTimeout(timerRef.current);
      if (!loading) {
        setMessage("");
        return;
      }
      timerRef.current = setTimeout(() => {
        const base = "Loading page...";
        // VoiceOver skips identical consecutive status messages even after clearing.
        const next = lastMessageRef.current === base ? `${base}\u00A0` : base;
        lastMessageRef.current = next;
        setMessage(next);
      }, 100);
    };

    listeners.add(onLoadingChange);
    if (activeLoaders > 0) onLoadingChange(true);
    return () => {
      clearTimeout(timerRef.current);
      listeners.delete(onLoadingChange);
    };
  }, []);

  return (
    <p className="sr-only" role="status">
      {message}
    </p>
  );
}

/** Signals the persistent RouteLoadingRegion while a route loading.tsx fallback is mounted. */
export function RouteLoadingAnnouncer() {
  useEffect(() => {
    activeLoaders += 1;
    notifyListeners();
    return () => {
      activeLoaders = Math.max(0, activeLoaders - 1);
      notifyListeners();
    };
  }, []);
  return null;
}
