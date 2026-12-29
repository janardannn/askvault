"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { EMPTY, type Graph } from "./memory/graph";
import type { Memory } from "./memory/memory";
import type { Safe, SafeState } from "./safe";

export interface MemoryContextValue {
  safe: Safe | null;
  /** Null until the passphrase was given. */
  memory: Memory | null;
  /** Why it couldn't be opened, in words. */
  problem: string | null;
  /** It is being learned from something right now. */
  learning: boolean;
}
export const MemoryContext = createContext<MemoryContextValue>({ safe: null, memory: null, problem: null, learning: false });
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
