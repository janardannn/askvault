"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { desk } from "@/lib/desk";
import type { LockedRemote } from "@/lib/locked-remote";
import { Memory } from "@/lib/memory/memory";
import type { Remote } from "@/lib/remote";
import { Safe } from "@/lib/safe";
import { saveSettings } from "@/lib/settings";
import { alsoUnsaved } from "@/lib/unsaved";
import { MemoryContext, useSafeState } from "@/lib/use-memory";

const UNREACHABLE = "The saved passphrase check couldn’t be loaded.";
const wordsFor = (err: unknown) => (err instanceof Error && err.message ? err.message : UNREACHABLE);

interface Props {
  remote: Remote;
  person: string;
  /** Gets the key as well, for the chats. */
  chats?: LockedRemote | null;
  /** Another lock was opened than the one before, so what is on the screen belongs to chats that are gone. */
  onOtherLock?: () => void;
  children: React.ReactNode;
}

/** Holds the passphrase of the person who is signed in, and opens what it locks. */
export function MemoryProvider({ remote, person, chats = null, onOtherLock, children }: Props) {
  const safe = useMemo(() => new Safe(remote, person), [remote, person]);
  const [memory, setMemory] = useState<Memory | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [chatsLeft, setChatsLeft] = useState(false);
  const value = useMemo(
    () => ({ remote, safe, memory, problem, chatsLeft, learning: false, meaning: null, tryAgain: () => setTries((n) => n + 1) }),
    [remote, safe, memory, problem, chatsLeft],
  );
  const other = useRef(onOtherLock);
  other.current = onOtherLock;

  useEffect(() => {
    let live = true;
    setProblem(null);
    if (safe.state.is === "unknown") safe.look().catch((err) => live && setProblem(wordsFor(err)));
    return () => void (live = false);
  }, [safe, tries]);

  useEffect(() => {
    if (!chats) return;
    const look = () => void (safe.state.is === "open" && chats.use(safe.state) && other.current?.());
    chats.onOtherLock = () => void safe.isCurrent().catch(() => {});
    look();
    const off = safe.onChange(look);
    let live = true;
    // after they are loaded, so that nothing is fetched twice at the same time
    desk()
      .loaded("chat")
      .then(() => live && chats.lockAll())
      .then(
        (isNews) => {
          if (!live) return;
          setChatsLeft(false);
          if (isNews) saveSettings({ lockedNews: true });
        },
        () => live && setChatsLeft(true),
      );
    return () => {
      live = false;
      off();
    };
  }, [safe, chats, tries]);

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
