/** Separate browsers, each with its own storage. */
import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One browser. Call it to make this the browser the code runs in. */
export function device() {
  const idb = new IDBFactory();
  // tabs of one browser hear each other, but never themselves
  const tabs = new Set<any>();
  class Channel {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    constructor() {
      tabs.add(this);
    }
    postMessage(data: unknown) {
      if (!tabs.has(this)) throw Object.assign(new Error("Channel is closed"), { name: "InvalidStateError" });
      for (const tab of tabs) if (tab !== this) setTimeout(() => tabs.has(tab) && tab.onmessage?.({ data }));
    }
    close() {
      tabs.delete(this);
    }
  }
  const saved = new Map<string, string>();
  const storage = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, String(v)),
    removeItem: (k: string) => void saved.delete(k),
  };
  return () => {
    globalThis.indexedDB = idb;
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("BroadcastChannel", Channel);
  };
}
