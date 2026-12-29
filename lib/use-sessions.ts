"use client";

import { useCallback, useEffect, useState } from "react";
import type { UIMessage } from "ai";
import { filtersOf, getChat, lastQuestion, newChatId, type MetaEvt, type StoredChat } from "./chats";
import { asChoice, type EffortChoice } from "./effort";
import type { Filters } from "./engine/protocol";
import { editedAt } from "./records";

export interface Session {
  key: string; // a new one every time the chat is loaded
  id: string;
  messages: UIMessage[];
  events: MetaEvt[];
  /** What the next question in this chat is limited to. */
  filters: Filters;
  /** The model choice of this chat alone, or null when it follows the one for all chats. */
  pref: string | null;
  /** The same for how long the model thinks. */
  effort: EffortChoice | null;
  /** Whether this chat uses the memory and is learned from. */
  memory: boolean;
  /** It is kept out of sight, see lib/hidden.ts. */
  hidden: boolean;
  /** When one of the three was last chosen. */
  choseAt?: number;
  /** The chat was open already and is drawn anew, so the person can be busy somewhere else. */
  again?: boolean;
  /** The messages of a stored version with the same ones, in which a reading can have been started. */
  stored?: UIMessage[];
}

/** A chat without a question yet, and what was chosen for its first one. */
export type NewChat = Pick<Session, "id" | "filters" | "pref" | "effort" | "memory" | "hidden">;

const blank = (chat: NewChat = { id: newChatId(), filters: {}, pref: null, effort: null, memory: true, hidden: false }): Session => ({ key: chat.id, messages: [], events: [], ...chat });

/** `filters` for a question that isn't sent yet. Otherwise the last one's count. */
const from = (chat: StoredChat, filters = filtersOf(lastQuestion(chat.messages))): Session => ({
  key: crypto.randomUUID(),
  id: chat.id,
  messages: chat.messages,
  events: chat.events ?? [],
  filters,
  pref: chat.pref ?? null,
  effort: asChoice(chat.effort),
  memory: chat.memory !== false,
  hidden: !!chat.hidden,
  choseAt: chat.choseAt,
});

/** In milliseconds. `busy` hears of a question a moment after it was asked, and by then another chat can be in front. */
const PAUSE = 500;

/** The chat in front, plus any others with something still going on, so leaving one doesn't cut it off. `start` is a new chat to begin with. */
export function useSessions(busy: ReadonlySet<string>, start?: NewChat) {
  const [{ sessions, active }, set] = useState(() => {
    const first = blank(start);
    return { sessions: [first], active: first.id };
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      set((s) => {
        const kept = s.sessions.filter((x) => x.id === s.active || busy.has(x.id));
        return kept.length === s.sessions.length ? s : { ...s, sessions: kept };
      });
    }, PAUSE);
    return () => clearTimeout(timer);
  }, [busy, active]);

  /** Brings an open chat to the front, or adds this one. */
  const show = useCallback((session: Session) => {
    set((s) => ({ sessions: s.sessions.some((x) => x.id === session.id) ? s.sessions : [...s.sessions, session], active: session.id }));
  }, []);

  /** `left` is a new chat that was left before anything was sent. */
  const startNew = useCallback((left?: NewChat) => show(blank(left)), [show]);

  /**
   * The list a chat comes from can be a moment behind what was just saved. The next
   * question is saved with all that is shown here, so it would be saved over the rest.
   */
  const catchUp = useCallback((key: string, chat: StoredChat, filters: (x: Session) => Filters | undefined) => {
    const update = (now: StoredChat | null) => {
      if (!now || editedAt(now) <= editedAt(chat)) return;
      // by its key, since a chat that was still open has everything already
      set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.key === key ? { ...from(now, filters(x)), again: true } : x)) }));
    };
    void getChat(chat.id).then(update, () => {});
  }, []);

  const open = useCallback(
    (chat: StoredChat, filters?: Filters) => {
      const session = from(chat, filters);
      show(session);
      catchUp(session.key, chat, () => filters);
    },
    [show, catchUp],
  );

  /** A newer version of a chat that is open here came in. */
  const reload = useCallback((chat: StoredChat) => {
    const session = { ...from(chat), again: true };
    set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === chat.id ? { ...session, filters: x.filters } : x)) }));
    catchUp(session.key, chat, (x) => x.filters);
  }, [catchUp]);

  /** Takes over what another device or tab can change without a new message: the model and effort of a chat, and readings that were started. */
  const follow = useCallback((chat: StoredChat) => {
    const chosen = { pref: chat.pref ?? null, effort: asChoice(chat.effort), memory: chat.memory !== false, choseAt: chat.choseAt };
    set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === chat.id ? { ...x, stored: chat.messages, hidden: !!chat.hidden, ...((chat.choseAt ?? 0) >= (x.choseAt ?? 0) && chosen) } : x)) }));
  }, []);

  const toFront = useCallback((id: string) => set((s) => (s.sessions.some((x) => x.id === id) ? { ...s, active: id } : s)), []);

  /** For a chat that was deleted. Closing it stops an answer that is still being written. */
  const drop = useCallback((id: string) => {
    set((s) => {
      const left = s.sessions.filter((x) => x.id !== id);
      if (s.active !== id) return { ...s, sessions: left };
      const next = blank();
      return { sessions: [...left, next], active: next.id };
    });
  }, []);

  /** Changes the filters of the chat in front. */
  const setFilters = useCallback((change: (now: Filters) => Filters) => {
    set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === s.active ? { ...x, filters: change(x.filters) } : x)) }));
  }, []);

  /** Gives the chat in front its own model, or null to have it follow the one for all chats. */
  const setPref = useCallback((pref: string | null) => {
    set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === s.active ? { ...x, pref, choseAt: Date.now() } : x)) }));
  }, []);

  /** The same for how long the model thinks. */
  const setEffort = useCallback((effort: EffortChoice | null) => {
    set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === s.active ? { ...x, effort, choseAt: Date.now() } : x)) }));
  }, []);

  /** Whether the chat in front uses the memory and is learned from. */
  const setMemory = useCallback((memory: boolean) => {
    set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === s.active ? { ...x, memory, choseAt: Date.now() } : x)) }));
  }, []);

  return { sessions, active, startNew, open, toFront, reload, follow, drop, setFilters, setPref, setEffort, setMemory };
}
