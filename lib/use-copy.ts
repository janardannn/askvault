"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { deskIfOpen } from "./desk";
import { excludedIn, getSettings, useSettings } from "./settings";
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
  | { is: "saved"; at: number; notes: number; /** Notes that can't be in it. */ tooLarge: string[] }
  | { is: "failed"; why: string };

export const CopyContext = createContext<CopyState>({ is: "off" });
export const useCopyState = () => useContext(CopyContext);

/** A folder that is being changed or synced settles first. */
const QUIET = 4_000;
const AGAIN = 5 * 60_000;

/**
 * Keeps the locked copy like the folder, for as long as both the folder and the passphrase are open.
 * When it is the copy that is open, it only loses what is left out.
 */
export function useCopy(workspace: Workspace, { notes, label }: VaultView, quiet = QUIET): CopyState {
  const { vaultId, engine, folder, copy } = workspace;
  const settings = useSettings();
  const { remote, safe: lock } = useMemory();
  const safe = useSafeState();
  const key = safe.is === "open" ? safe.key : null;
  const [state, setState] = useState<CopyState>({ is: "off" });
  const [tries, setTries] = useState(0);
  const wanted = !!copy || (settings.copies.includes(vaultId) && !!folder);
  const isRead = !!notes;
  const leftOut = excludedIn(settings, vaultId).join("\n");
  // the list is made anew every time the folder is checked, and a save that is going on mustn't start over for that
  const print = useMemo(() => (notes ?? []).map((n) => `${n.path}|${n.modifiedAt}|${n.sizeKB}`).join("\n"), [notes]);
  const listed = useRef(notes);
  listed.current = notes;

  useEffect(() => {
    if (!wanted || !remote) return setState({ is: "off" });
    if (!key || !isRead) return setState({ is: "waiting" });
    const control = new AbortController();
    const { signal } = control;
    const onStep = (done: number, total: number) => signal.aborted || (done % 20 && done !== total) || setState({ is: "saving", done, total });
    const listing = () => (copy ? [] : (listed.current ?? []));
    /** On another device the copy can have been deleted, or the passphrase started over, and this one mustn't undo that. */
    const isStillWanted = async () => {
      await deskIfOpen()?.refresh().catch(() => {});
      return !signal.aborted && (!!copy || getSettings().copies.includes(vaultId)) && (await lock?.isCurrent()) !== false;
    };
    const keep = async () => ((await isStillWanted()) ? keepCopy({ remote, key, vaultId, label, notes: listing(), engine, signal, onStep: (d, t) => void onStep(d, t) }) : null);
    let again: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      keep().then(
        (kept) => signal.aborted || setState(kept ? { is: "saved", at: kept.at, notes: kept.notes, tooLarge: kept.tooLarge } : { is: "waiting" }),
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
  }, [wanted, remote, lock, key, isRead, print, leftOut, label, vaultId, engine, copy, tries, quiet]);

  return state;
}
