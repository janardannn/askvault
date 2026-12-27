import { useSyncExternalStore } from "react";

/** Something kept in localStorage, which every open tab reads and changes. */
export interface Stored<T> {
  /** What is saved now, never an older copy held in memory. */
  get: () => T;
  set: (value: T) => void;
  subscribe: (cb: () => void) => () => void;
  /** Used while nothing is saved, and on the server. */
  empty: T;
}

/** `parse` gets whatever was saved, or null, and has to make sense of it. */
export function stored<T>(key: string, parse: (saved: unknown) => T): Stored<T> {
  const empty = parse(null);
  let last: { raw: string | null; value: T } = { raw: null, value: empty };
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  // Chrome sends this to every tab except the one that made the change
  const onStorage = (e: StorageEvent) => {
    if (e.key === key || e.key === null) tell();
  };

  return {
    empty,
    get() {
      try {
        const raw = localStorage.getItem(key);
        if (raw !== last.raw) last = { raw, value: raw === null ? empty : parse(JSON.parse(raw)) };
        return last.value;
      } catch {
        return empty; // no storage here, or not something askvault wrote
      }
    },
    set(value) {
      localStorage.setItem(key, JSON.stringify(value));
      tell();
    },
    subscribe(cb) {
      if (!listeners.size) window.addEventListener("storage", onStorage);
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
        if (!listeners.size) window.removeEventListener("storage", onStorage);
      };
    },
  };
}

export function useStored<T>({ subscribe, get, empty }: Stored<T>): T {
  return useSyncExternalStore(subscribe, get, () => empty);
}
