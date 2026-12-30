/**
 * Chats that are kept out of sight. They are saved and locked like all the others, and
 * only show while their folder is open, which takes the passphrase or a
 * fingerprint each time. Every list, search and menu has to leave them out.
 */

import { createContext, useContext } from "react";
import type { StoredChat } from "./chats";
import { reportsIn } from "./thorough";

/** The folder closes by itself when nobody looked at the page for this long. */
export const AWAY = 5 * 60_000;

export interface Hidden {
  chats: ReadonlySet<string>;
  /** Their reports, which would give away what they are about. */
  reports: ReadonlySet<string>;
}
/** `more` are chats that are open here and hidden, with the reports in them: the saved ones can be a moment behind. */
export function hiddenIn(chats: StoredChat[] | null, more: { id: string; reports: string[] }[] = []): Hidden {
  const isMore = new Set(more.map((m) => m.id));
  const [away, seen] = [(chats ?? []).filter((c) => c.hidden || isMore.has(c.id)), (chats ?? []).filter((c) => !c.hidden && !isMore.has(c.id))];
  const elsewhere = new Set(seen.flatMap((c) => reportsIn(c.messages)));
  const reports = [...away.flatMap((c) => [...reportsIn(c.messages), ...(c.hides ?? [])]), ...more.flatMap((m) => m.reports)];
  return { chats: new Set([...away.map((c) => c.id), ...isMore]), reports: new Set(reports.filter((id) => !elsewhere.has(id))) };
}

export interface HiddenState {
  /** The folder is open, so they can be shown. */
  isOpen: boolean;
  /** Whether this chat or report mustn't be shown or named right now. */
  isOut: (kind: "chat" | "report", id: string) => boolean;
}
export const HiddenContext = createContext<HiddenState>({ isOpen: false, isOut: () => false });
export const useHidden = () => useContext(HiddenContext);
