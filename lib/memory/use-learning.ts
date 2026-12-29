"use client";

import { useEffect, useRef, useState } from "react";
import type { StoredChat } from "../chats";
import { leftOutIn } from "../left-out";
import { catchUp } from "../settings";
import { useGraph } from "../use-memory";
import { nextToLearn } from "./from-chat";
import type { Memory } from "./memory";
import { learnFromChat, type Teacher } from "./teach";

/** After a failure, a chat has to wait this long. Without credit, every try would fail the same way. */
const AGAIN = 10 * 60_000;
const LONGEST_TIMER = 30 * 60_000;

/** Learns from chats once they are quiet, one after the other. True while it does. */
export function useLearning({
  memory,
  on,
  chats,
  mine,
  active,
  busy,
  teacher,
}: {
  memory: Memory | null;
  on: boolean;
  chats: StoredChat[] | null | undefined;
  /** Answered in this tab. */
  mine: ReadonlySet<string>;
  active: string | null;
  busy: ReadonlySet<string>;
  teacher: (signal: AbortSignal, model: string) => Teacher;
}): boolean {
  const graph = useGraph();
  const [learning, setLearning] = useState(false);
  const [tick, setTick] = useState(0);
  const failed = useRef(new Map<string, number>()).current;
  const teach = useRef(teacher);
  teach.current = teacher;

  // a reading that has started goes on when something else changes, and ends when the memory is closed or switched off
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), [memory, on]);

  useEffect(() => {
    if (!memory || !on || !chats || learning) return;
    const ready = chats.filter((c) => (failed.get(c.id) ?? 0) < Date.now());
    const next = nextToLearn(ready, graph, { mine, active, busy });
    const wait = next ? next.wait : failed.size ? Math.min(...failed.values()) - Date.now() : null;
    if (wait === null) return;
    const timer = setTimeout(() => {
      if (!next) return setTick((n) => n + 1);
      const control = (stop.current = new AbortController());
      setLearning(true);
      void inTurn(async () => {
        // another device may have been there first, or have left out a folder
        const [hasLeftOut] = await Promise.all([leftOutIn(next.chat), memory.refresh(), catchUp()]);
        await learnFromChat(memory, next.chat, teach.current(control.signal, next.chat.model), hasLeftOut);
        failed.delete(next.chat.id);
      })
        .catch((err) => {
          if (control.signal.aborted) return;
          console.warn("[askvault] couldn't learn from a chat:", err);
          failed.set(next.chat.id, Date.now() + AGAIN);
        })
        .finally(() => setLearning(false));
    }, Math.min(LONGEST_TIMER, Math.max(0, wait)));
    return () => clearTimeout(timer);
  }, [memory, on, chats, graph, mine, active, busy, learning, tick, failed]);

  return learning;
}

/** One tab at a time, so that a chat isn't paid for twice. */
async function inTurn(run: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return run();
  await navigator.locks.request("askvault.learning", run);
}
