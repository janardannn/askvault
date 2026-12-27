"use client";

import { useSyncExternalStore } from "react";

/** Short messages for screen readers, spoken from one live region. */
let message = "";
const listeners = new Set<() => void>();

export function announce(text: string) {
  // a repeated message has to differ, or it isn't spoken again
  message = text === message ? `${text}\u00a0` : text;
  listeners.forEach((l) => l());
}

export function useAnnouncement(): string {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => message,
    () => "",
  );
}
