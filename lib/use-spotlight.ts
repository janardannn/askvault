"use client";

import { useEffect } from "react";

/** Lets cards light up where the pointer is. The style sheets read --mx and --my. */
export function useSpotlight(selector = ".starter, .spotlight") {
  useEffect(() => {
    const follow = (e: PointerEvent) => {
      const card = (e.target as Element | null)?.closest?.<HTMLElement>(selector);
      if (!card) return;
      const { left, top } = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - left}px`);
      card.style.setProperty("--my", `${e.clientY - top}px`);
    };
    window.addEventListener("pointermove", follow, { passive: true });
    return () => window.removeEventListener("pointermove", follow);
  }, [selector]);
}
