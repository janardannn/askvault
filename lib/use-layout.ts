"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/** Sizes and open state of the two side panels, remembered between visits. */
export interface Layout {
  sidebar: number;
  sidebarOpen: boolean;
  panel: number;
  /** null until the person opens or closes it: then it opens by itself when there is something to show. */
  panelOpen: boolean | null;
}

export const LIMITS = { sidebar: { min: 220, max: 420 }, panel: { min: 300, max: 640 } };

const KEY = "askvault.layout.v1";
const DEFAULTS: Layout = { sidebar: 272, sidebarOpen: true, panel: 380, panelOpen: null };

function load(): Layout {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export function useLayout(): [Layout, (patch: Partial<Layout>) => void] {
  const [layout, setLayout] = useState(DEFAULTS);
  useEffect(() => setLayout(load()), []);
  const change = useCallback((patch: Partial<Layout>) => {
    setLayout((now) => ({ ...now, ...patch }));
    // each tab keeps its own look, but doesn't undo what another one saved
    localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch }));
  }, []);
  return [layout, change];
}

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}
