"use client";

import { createContext, useContext, useEffect, useRef, type RefObject } from "react";

/** Asked before something typed would go away. Says why in its own place and returns true to stay. */
export const UnsavedContext = createContext<RefObject<(() => boolean) | null> | null>(null);

export const useUnsaved = () => useContext(UnsavedContext);

/** While this is shown, closing it by accident asks `stay` first. */
export function useStay(stay: () => boolean) {
  const unsaved = useUnsaved();
  const latest = useRef(stay);
  latest.current = stay;
  useEffect(() => {
    if (!unsaved) return;
    unsaved.current = () => latest.current();
    return () => void (unsaved.current = null);
  }, [unsaved]);
}
