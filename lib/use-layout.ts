"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { kept } from "./use-stored";

/** Sizes and open state of the two side panels, remembered between visits. */
export interface Layout {
  sidebar: number;
  sidebarOpen: boolean;
  panel: number;
  /** null until the person opens or closes it: then it opens by itself when there is something to show. */
  panelOpen: boolean | null;
}

const LIMITS = { sidebar: { min: 220, max: 420, share: 0.28 }, panel: { min: 300, max: 640, share: 0.42 } };

/** How wide each of the two can be in this window, so that a chat between them keeps its room. */
export function useLimits(): Record<keyof typeof LIMITS, { min: number; max: number }> {
  const width = useSyncExternalStore(onResize, () => window.innerWidth, () => Infinity);
  const inWindow = ({ min, max, share }: (typeof LIMITS)["panel"]) => ({ min, max: Math.max(min, Math.min(max, Math.floor(share * width))) });
  return { sidebar: inWindow(LIMITS.sidebar), panel: inWindow(LIMITS.panel) };
}
const onResize = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

const DEFAULTS: Layout = { sidebar: 272, sidebarOpen: true, panel: 380, panelOpen: null };

/** The one thing besides the link to the folder that stays in this browser, because it fits this window. */
const saved = kept<Layout>("askvault.layout.v1", (value) => ({ ...DEFAULTS, ...(value as Partial<Layout> | null) }));

export function useLayout(): [Layout, (patch: Partial<Layout>) => void] {
  const [layout, setLayout] = useState(DEFAULTS);
  useEffect(() => setLayout(saved.get()), []);
  const change = useCallback((patch: Partial<Layout>) => {
    setLayout((now) => ({ ...now, ...patch }));
    // each tab keeps its own look, but doesn't undo what another one saved
    saved.set({ ...saved.get(), ...patch });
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
