"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { EMPTY, type Graph } from "./memory/graph";
import type { Along } from "./memory/along";
import type { Meaning } from "./memory/meaning";
import type { Memory } from "./memory/memory";
import type { Remote } from "./remote";
import type { PasskeyLock } from "./lock";
import { canUsePasskeys } from "./passkey";
import type { Safe, SafeState } from "./safe";

export interface MemoryContextValue {
  /** Where what is locked is saved. */
  remote: Remote | null;
  safe: Safe | null;
  /** Null until the passphrase was given. */
  memory: Memory | null;
  /** Why it couldn't be opened, in words. */
  problem: string | null;
  /** It is being learned from something right now. */
  learning: boolean;
  /** Why it couldn't learn from the last chat, in words. */
  trouble?: string | null;
  /** Learns from the notes that are opened for an answer. Null while it may not. */
  along?: Along | null;
  /** Finds entries by meaning. Null outside the workspace. */
  meaning: Meaning | null;
  /** Some chats from before couldn't be locked with the passphrase yet. */
  chatsLeft?: boolean;
  /** Set where a problem can be tried away. */
  tryAgain?: () => void;
}
export const MemoryContext = createContext<MemoryContextValue>({ remote: null, safe: null, memory: null, problem: null, learning: false, meaning: null });
export const useMemory = () => useContext(MemoryContext);

const nothing = () => () => {};
const UNKNOWN: SafeState = { is: "unknown" };

export function useGraph(): Graph {
  const { memory } = useMemory();
  return useSyncExternalStore(memory?.onChange ?? nothing, () => memory?.graph ?? EMPTY, () => EMPTY);
}
export function useSafeState(): SafeState {
  const { safe } = useMemory();
  return useSyncExternalStore(safe?.onChange ?? nothing, () => safe?.state ?? UNKNOWN, () => UNKNOWN);
}

const NO_PASSKEYS: PasskeyLock[] = [];
/** What opens the lock besides the passphrase. */
export function usePasskeys(safe: Safe | null): PasskeyLock[] {
  return useSyncExternalStore(safe?.onChange ?? nothing, () => safe?.passkeys ?? NO_PASSKEYS, () => NO_PASSKEYS);
}
/** Whether this browser can ask for a fingerprint. Null until it has said so. */
export function useCanUsePasskeys(): boolean | null {
  const [can, setCan] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void canUsePasskeys().then((yes) => live && setCan(yes));
    return () => void (live = false);
  }, []);
  return can;
}
