"use client";

import { useEffect, useRef } from "react";
import { nameChat, type ToName } from "./title";
import { deriveTitle, setChatName, type StoredChat } from "./chats";
import { leftOutIn } from "./left-out";
import { catchUp, getSettings } from "./settings";

/** The first that has any: an answer can also be a question back, with nothing but choices. */
const textOf = (chat: StoredChat, role: "user" | "assistant") => {
  for (const m of chat.messages) {
    const text = m.role === role ? m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ").trim() : "";
    if (text) return text;
  }
  return "";
};

/** Gives chats that were answered in this tab a name, once each. The first words of the question stay when that doesn't work. */
export function useNaming({ on, chats, mine, busy, name = nameChat, onNamed }: {
  on: boolean;
  chats: StoredChat[] | null | undefined;
  /** Answered in this tab. */
  mine: ReadonlySet<string>;
  busy: ReadonlySet<string>;
  name?: (what: ToName) => Promise<string | null>;
  onNamed: () => void;
}) {
  const tried = useRef(new Set<string>()).current;
  const told = useRef(onNamed);
  told.current = onNamed;
  useEffect(() => {
    if (!on) return;
    for (const chat of chats ?? []) {
      if (!mine.has(chat.id) || busy.has(chat.id) || tried.has(chat.id) || chat.titleCustom || chat.named) continue;
      const [question, answer] = [textOf(chat, "user"), textOf(chat, "assistant")];
      // the title still has to be the one made of the first words, also for a chat from an earlier version
      if (!question || !answer || chat.title !== deriveTitle(chat.messages)) continue;
      tried.add(chat.id);
      void (async () => {
        const [hasLeftOut] = await Promise.all([leftOutIn(chat), catchUp()]);
        // what came from a folder that is left out by now isn't sent again, not even for a name
        if (hasLeftOut()) return;
        const title = await name({ question, answer, model: chat.model, allowTraining: getSettings().allowTraining });
        if (!title) return;
        await setChatName(chat.id, title);
        told.current();
      })().catch(() => {});
    }
  }, [on, chats, mine, busy, name, tried]);
}
