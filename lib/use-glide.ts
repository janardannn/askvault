"use client";

import { useLayoutEffect, useRef } from "react";

/** Tells the style sheet where the chosen one (.on) of a row is, so its mark can glide there. */
export function useGlide<T extends HTMLElement>(chosen: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const place = () => {
      const on = row.querySelector<HTMLElement>(":scope > .on");
      row.style.setProperty("--glide-x", `${on?.offsetLeft ?? 0}px`);
      row.style.setProperty("--glide-w", `${on?.offsetWidth ?? 0}px`);
      // a row can break into two
      row.style.setProperty("--glide-y", `${on?.offsetTop ?? 0}px`);
      row.style.setProperty("--glide-h", `${on?.offsetHeight ?? 0}px`);
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(place); // fonts and counts change how wide things are
    for (const el of [row, ...row.children]) watch.observe(el);
    return () => watch.disconnect();
  }, [chosen]);
  return ref;
}
