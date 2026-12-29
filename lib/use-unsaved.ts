"use client";

import { useSyncExternalStore } from "react";
import { deskIfOpen, onDesk } from "./desk";

type Unsaved = ReturnType<NonNullable<ReturnType<typeof deskIfOpen>>["unsaved"]>;
const NONE: Unsaved = { count: 0, problem: null, code: null };

function subscribe(cb: () => void): () => void {
  let off = () => {};
  const follow = () => {
    off();
    off = deskIfOpen()?.onUnsaved(cb) ?? (() => {});
  };
  follow();
  const offDesk = onDesk(() => (follow(), cb()));
  return () => {
    off();
    offDesk();
  };
}

/** What isn't in the database yet, and what is in the way. */
export const useUnsaved = (): Unsaved => useSyncExternalStore(subscribe, () => deskIfOpen()?.unsaved() ?? NONE, () => NONE);
