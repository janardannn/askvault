"use client";

import { useEffect, useMemo, useState } from "react";
import { Memory } from "@/lib/memory/memory";
import type { Remote } from "@/lib/remote";
import { Safe } from "@/lib/safe";
import { alsoUnsaved } from "@/lib/unsaved";
import { MemoryContext, useSafeState } from "@/lib/use-memory";

const UNREACHABLE = "The saved passphrase check couldn’t be loaded.";
const wordsFor = (err: unknown) => (err instanceof Error && err.message ? err.message : UNREACHABLE);

/** Holds the passphrase of the person who is signed in, and opens what it locks. */
export function MemoryProvider({ remote, person, children }: { remote: Remote; person: string; children: React.ReactNode }) {
  const safe = useMemo(() => new Safe(remote, person), [remote, person]);
  const [memory, setMemory] = useState<Memory | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const value = useMemo(
    () => ({ remote, safe, memory, problem, learning: false, meaning: null, tryAgain: () => setTries((n) => n + 1) }),
    [remote, safe, memory, problem],
  );

  useEffect(() => {
    let live = true;
    setProblem(null);
    if (safe.state.is === "unknown") safe.look().catch((err) => live && setProblem(wordsFor(err)));
    return () => void (live = false);
  }, [safe, tries]);

  // locking one tab locks the others too
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("askvault-lock");
    let wasOpen = safe.state.is === "open";
    const off = safe.onChange(() => {
      const isOpen = safe.state.is === "open";
      if (wasOpen && !isOpen) channel.postMessage(person);
      wasOpen = isOpen;
    });
    channel.onmessage = ({ data }) => void (data === person && safe.close());
    return () => {
      off();
      channel.close();
    };
  }, [safe, person]);

  return (
    <MemoryContext.Provider value={value}>
      <Opener remote={remote} safe={safe} tries={tries} onMemory={setMemory} onProblem={setProblem} />
      {children}
    </MemoryContext.Provider>
  );
}

function Opener({ remote, safe, tries, onMemory, onProblem }: { remote: Remote; safe: Safe; tries: number; onMemory: (memory: Memory | null) => void; onProblem: (problem: string | null) => void }) {
  const state = useSafeState();
  const key = state.is === "open" ? state.key : null;
  useEffect(() => {
    if (!key) return;
    let live = true;
    let opened: Memory | null = null;
    Memory.open(remote, key, undefined, () => safe.isCurrent()).then(
      (memory) => {
        if (!live) return memory.close();
        opened = memory;
        onProblem(null);
        onMemory(memory);
      },
      (err) => live && onProblem(wordsFor(err)),
    );
    const onShown = () => document.visibilityState === "visible" && void opened?.refresh().catch(() => {});
    document.addEventListener("visibilitychange", onShown);
    const uncount = alsoUnsaved(() => opened?.unsaved ?? 0);
    return () => {
      live = false;
      uncount();
      document.removeEventListener("visibilitychange", onShown);
      opened?.close();
      onMemory(null);
    };
  }, [remote, safe, key, tries, onMemory, onProblem]);
  return null;
}
