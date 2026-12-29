"use client";

import { useEffect, useRef, useState } from "react";
import { ensureCatalog } from "../catalog";
import { getChat, type StoredChat } from "../chats";
import { leftOutIn } from "../left-out";
import { catchUp } from "../settings";
import { useGraph } from "../use-memory";
import { nextToLearn, QUIET } from "./from-chat";
import type { Memory } from "./memory";
import { learnFromChat, type Teacher } from "./teach";
import { isFree, teacherModel } from "./teacher";
import { inTurn, LONGEST_SAVE, wordsFor } from "./turns";

/** After a failure, a chat has to wait this long. Without credit, every try would fail the same way. */
const AGAIN = 10 * 60_000;
const LONGEST_TIMER = 30 * 60_000;
const pause = (chat: StoredChat) => (isFree(teacherModel(chat.model)) ? QUIET : 0);

/** Learns from chats as soon as they are answered, one after the other. `trouble` says why the last try failed. */
export function useLearning({
  memory,
  on,
  chats,
  mine,
  active,
  busy,
  teacher,
  choice,
}: {
  memory: Memory | null;
  on: boolean;
  chats: StoredChat[] | null | undefined;
  /** Answered in this tab. */
  mine: ReadonlySet<string>;
  active: string | null;
  busy: ReadonlySet<string>;
  teacher: (signal: AbortSignal, model: string) => Teacher;
  /** The model that was chosen for learning. Another one gets its try at once. */
  choice?: string;
}): { learning: boolean; trouble: string | null } {
  const graph = useGraph();
  const [learning, setLearning] = useState(false);
  const [tick, setTick] = useState(0);
  const [trouble, setTrouble] = useState<{ choice?: string; text: string } | null>(null);
  const tried = useRef(choice);
  const failed = useRef(new Map<string, number>()).current;
  const teach = useRef(teacher);
  teach.current = teacher;

  // a reading that has started goes on when something else changes, and ends when the memory is closed or switched off
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), [memory, on]);

  useEffect(() => {
    if (!memory || !on || !chats || learning) return;
    if (tried.current !== choice) (failed.clear(), (tried.current = choice));
    for (const [id, until] of failed) if (until <= Date.now()) failed.delete(id); // also for a chat that is gone
    const ready = chats.filter((c) => !failed.has(c.id));
    const next = nextToLearn(ready, graph, { mine, active, busy, pause });
    const wait = next ? next.wait : failed.size ? Math.min(...failed.values()) - Date.now() : null;
    if (wait === null) return;
    const timer = setTimeout(() => {
      if (!next) return setTick((n) => n + 1);
      const control = (stop.current = new AbortController());
      setLearning(true);
      void inTurn(async () => {
        // another device may have been there first, or have left out a folder, or have gone on with the chat
        await Promise.all([memory.refresh(), catchUp(), ensureCatalog()]); // which models are small is in the catalogue
        const chat = await getChat(next.chat.id);
        const still = chat && nextToLearn([chat], memory.graph, { mine, active, busy, pause });
        if (!still || still.wait > 1_000) return void failed.set(next.chat.id, Date.now() + QUIET);
        const who = teach.current(control.signal, chat.model);
        try {
          const useless = await learnFromChat(memory, chat, who, await leftOutIn(chat));
          setTrouble(useless && { choice, text: useless.message });
        } catch (err) {
          if (!control.signal.aborted) setTrouble({ choice, text: wordsFor(err, who.model) });
          throw err;
        }
        failed.delete(chat.id);
        // the next tab has to see that this is done, but not to wait for a server that is away
        await Promise.race([memory.save(), new Promise((done) => setTimeout(done, LONGEST_SAVE))]);
      })
        .catch((err) => {
          if (control.signal.aborted) return;
          console.warn("[askvault] couldn't learn from a chat:", err);
          failed.set(next.chat.id, Date.now() + AGAIN);
        })
        .finally(() => setLearning(false));
    }, Math.min(LONGEST_TIMER, Math.max(0, wait)));
    return () => clearTimeout(timer);
  }, [memory, on, chats, graph, mine, active, busy, learning, tick, failed, choice]);

  return { learning, trouble: on && trouble && trouble.choice === choice ? trouble.text : null };
}
