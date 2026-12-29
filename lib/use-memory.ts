"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { EMPTY, type Graph } from "./memory/graph";
import type { Meaning } from "./memory/meaning";
import type { Memory } from "./memory/memory";
import type { Remote } from "./remote";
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
  /** Finds entries by meaning. Null outside the workspace. */
  meaning: Meaning | null;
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
