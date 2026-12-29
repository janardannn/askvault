/** What of a chat may be learned from: the person's own words, and the answers. Never what was read in notes or on web pages. */

import type { UIMessage } from "ai";
import type { StoredChat } from "../chats";
import type { MessageMeta } from "../engine/protocol";
import { getSettings } from "../settings";
import type { Graph } from "./graph";

const QUESTION = 2_000; // characters
const ANSWER = 1_500;
const MOST = 14_000;
/** A chat has to be quiet for this long, so that one conversation isn't read ten times. */
export const QUIET = 60_000;
/** After this long, whoever is there does it, also when the chat was answered on another device. */
export const LEFT = 10 * 60_000;

const wordsOf = (m: UIMessage) => (Array.isArray(m.parts) ? m.parts : []).flatMap((p) => (p?.type === "text" && typeof p.text === "string" ? [p.text] : [])).join("\n").trim();
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);

export interface Material {
  text: string;
  /** The last message in it. */
  upTo: string;
}

/** Nothing from before this is read: the memory was started, emptied or switched on then. */
const startOf = (graph: Graph) => Math.max(graph.since, getSettings().memory.since);

/** Null when there is nothing new, or nothing the person said. */
export function materialIn(chat: Pick<StoredChat, "id" | "messages" | "createdAt" | "learnFrom">, graph: Graph): Material | null {
  const start = Math.max(startOf(graph), chat.learnFrom ?? 0);
  // also when the last message that was read is gone, since its question was asked again
  const isNew = ({ metadata }: UIMessage) => (Date.parse((metadata as MessageMeta | undefined)?.createdAt ?? "") || chat.createdAt) >= start;
  const at = chat.messages.findIndex((m) => m.id === graph.seen[chat.id]);
  const fresh = chat.messages.slice(at + 1).filter(isNew);
  const last = fresh.at(-1);
  if (!last || !fresh.some((m) => m.role === "user" && wordsOf(m))) return null;
  // the latest counts most, so when it is too much the beginning goes
  const parts: string[] = [];
  let room = MOST;
  for (const m of [...fresh].reverse()) {
    const words = wordsOf(m);
    if (!words || (m.role !== "user" && m.role !== "assistant")) continue;
    const part = m.role === "user" ? `<said by="person">\n${cut(words, QUESTION)}\n</said>` : `<answered by="model">\n${cut(words, ANSWER)}\n</answered>`;
    if (part.length > room) break;
    room -= part.length;
    parts.unshift(part);
  }
  return parts.length ? { text: parts.join("\n"), upTo: last.id } : null;
}

/** The next chat to learn from, and how long to wait for it. `mine` were answered in this tab, `active` is in front, `busy` are being answered. */
export function nextToLearn(
  chats: StoredChat[],
  graph: Graph,
  { mine, active, busy, now = Date.now() }: { mine: ReadonlySet<string>; active: string | null; busy: ReadonlySet<string>; now?: number },
): { chat: StoredChat; wait: number } | null {
  let best: { chat: StoredChat; wait: number } | null = null;
  const start = startOf(graph);
  for (const chat of chats) {
    if (chat.memory === false || busy.has(chat.id) || chat.updatedAt < start) continue;
    const last = chat.messages.at(-1);
    if (!last || last.role !== "assistant" || graph.seen[chat.id] === last.id) continue;
    const quiet = now - chat.updatedAt;
    const wait = mine.has(chat.id) ? (chat.id === active ? QUIET - quiet : 0) : LEFT - quiet;
    if (!best || wait < best.wait) best = { chat, wait: Math.max(0, wait) };
  }
  return best;
}
