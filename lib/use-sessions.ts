"use client";

import { useCallback, useEffect, useState } from "react";
import type { UIMessage } from "ai";
import { newChatId, type MetaEvt, type StoredChat } from "./chats";

export interface Session {
  key: string; // changes when the chat is loaded again
  id: string;
  messages: UIMessage[];
  events: MetaEvt[];
}

const blank = (): Session => {
  const id = newChatId();
  return { key: id, id, messages: [], events: [] };
};

const from = (chat: StoredChat): Session => ({
  key: `${chat.id}:${chat.updatedAt}`,
  id: chat.id,
  messages: chat.messages,
  events: chat.events ?? [],
});

/** The chat in front, plus any others still being answered, so leaving one doesn't cut it off. */
export function useSessions(busy: ReadonlySet<string>) {
  const [{ sessions, active }, set] = useState(() => {
    const first = blank();
    return { sessions: [first], active: first.id };
  });

  useEffect(() => {
    set((s) => {
      const kept = s.sessions.filter((x) => x.id === s.active || busy.has(x.id));
      return kept.length === s.sessions.length ? s : { ...s, sessions: kept };
    });
  }, [busy, active]);

  const startNew = useCallback(() => {
    const next = blank();
    set((s) => ({ sessions: [...s.sessions, next], active: next.id }));
  }, []);

  const open = useCallback((chat: StoredChat) => {
    set((s) => ({
      sessions: s.sessions.some((x) => x.id === chat.id) ? s.sessions : [...s.sessions, from(chat)],
      active: chat.id,
    }));
  }, []);

  /** A sync brought in a newer version of a chat that is open here. */
  const reload = useCallback((chat: StoredChat) => {
    set((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === chat.id ? from(chat) : x)) }));
  }, []);

  return { sessions, active, startNew, open, reload };
}
