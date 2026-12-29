"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { excludedIn, useSettings } from "./settings";
import { keepCopy } from "./saved-copy";
import { useMemory, useSafeState } from "./use-memory";
import type { VaultView } from "./use-vault";
import type { Workspace } from "./workspace";

export type CopyState =
  /** Nobody asked for one, or there is no folder to copy. */
  | { is: "off" }
  /** It waits for the passphrase, or for the notes. */
  | { is: "waiting" }
  | { is: "saving"; done: number; total: number }
  | { is: "saved"; at: number; notes: number }
  | { is: "failed"; why: string };

export const CopyContext = createContext<CopyState>({ is: "off" });
export const useCopyState = () => useContext(CopyContext);

/** A folder that is being changed or synced settles first. */
const QUIET = 4_000;
const AGAIN = 5 * 60_000;

/** Keeps the locked copy like the folder, for as long as both the folder and the passphrase are open. */
export function useCopy(workspace: Workspace, { notes, label }: VaultView, quiet = QUIET): CopyState {
  const { vaultId, engine, folder, copy } = workspace;
  const settings = useSettings();
  const { remote } = useMemory();
  const safe = useSafeState();
  const key = safe.is === "open" ? safe.key : null;
  const [state, setState] = useState<CopyState>({ is: "off" });
  const [tries, setTries] = useState(0);
  const wanted = settings.copies.includes(vaultId) && !!folder && !copy;
  const leftOut = excludedIn(settings, vaultId).join("\n");
  // the list is made anew every time the folder is checked, and a save that is going on mustn't start over for that
  const print = useMemo(() => (notes ?? []).map((n) => `${n.path}|${n.modifiedAt}|${n.sizeKB}`).join("\n"), [notes]);
  const listed = useRef(notes);
  listed.current = notes;

  useEffect(() => {
    if (!wanted || !remote) return setState({ is: "off" });
    // an empty list can also be a disk that isn't there. It never replaces what was saved
    if (!key || !print) return setState({ is: "waiting" });
    const control = new AbortController();
    const { signal } = control;
    const onStep = (done: number, total: number) => signal.aborted || (done % 20 && done !== total) || setState({ is: "saving", done, total });
    const work = () => keepCopy({ remote, key, vaultId, label, notes: listed.current ?? [], engine, signal, onStep: (d, t) => void onStep(d, t) });
    let again: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      // one tab at a time, since each would write packs of its own
      (async () => (navigator.locks ? await navigator.locks.request(`askvault.copy.${vaultId}`, { signal }, work) : await work()))().then(
        (kept) => signal.aborted || setState({ is: "saved", at: kept.at, notes: kept.notes }),
        (err) => {
          if (signal.aborted) return;
          setState({ is: "failed", why: (err as Error)?.message || "It couldn’t be saved." });
          again = setTimeout(() => setTries((n) => n + 1), AGAIN);
        },
      );
    }, quiet);
    return () => {
      clearTimeout(timer);
      clearTimeout(again);
      control.abort();
    };
  }, [wanted, remote, key, print, leftOut, label, vaultId, engine, tries, quiet]);

  return state;
}
