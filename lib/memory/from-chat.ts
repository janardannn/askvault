/** What of a chat may be learned from: the person's own words, and the answers. What was opened for them is up to lib/memory/along.ts. */

import type { UIMessage } from "ai";
import type { StoredChat } from "../chats";
import type { MessageMeta } from "../engine/protocol";
import { getSettings } from "../settings";
import { thoroughIn } from "../thorough";
import type { Graph } from "./graph";

const QUESTION = 2_000; // characters
const ANSWER = 4_000;
/** Of one chat, at once. */
export const MOST_AT_ONCE = 14_000;
/** With a free model a chat has to be quiet for this long, so that one conversation doesn't use up its requests. */
export const QUIET = 60_000;
/** After this long, whoever is there does it, also when the chat was answered on another device. */
export const LEFT = 10 * 60_000;

/** Reports by id, as far as they are here. */
export type Reports = ReadonlyMap<string, string>;
const NO_REPORTS: Reports = new Map();

/** Stands for a message that was learned from. A thorough answer is another one once it has its report. */
export function markOf(m: UIMessage): string {
  const thorough = thoroughIn(m);
  return thorough ? `${m.id}/${thorough.report ?? ""}` : m.id;
}

const wordsOf = (m: UIMessage, reports: Reports) => reports.get(thoroughIn(m)?.report ?? "")?.trim() ?? textOf(m);
const textOf = (m: UIMessage) => (Array.isArray(m.parts) ? m.parts : []).flatMap((p) => (p?.type === "text" && typeof p.text === "string" ? [p.text] : [])).join("\n").trim();
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);

export interface Material {
  text: string;
  /** The last message in it. */
  upTo: string;
}

/** Nothing from before this is read: the memory was started, emptied or switched on then. */
const startOf = (graph: Graph) => Math.max(graph.since, getSettings().memory.since);

/** Null when there is nothing new, or nothing the person said. */
export function materialIn(chat: Pick<StoredChat, "id" | "messages" | "createdAt" | "learnFrom">, graph: Graph, reports = NO_REPORTS): Material | null {
  const start = Math.max(startOf(graph), chat.learnFrom ?? 0);
  // also when the last message that was read is gone, since its question was asked again
  const isNew = ({ metadata }: UIMessage) => (Date.parse((metadata as MessageMeta | undefined)?.createdAt ?? "") || chat.createdAt) >= start;
  const seen = graph.seen[chat.id];
  const at = chat.messages.findIndex((m) => markOf(m) === seen);
  // it was read before its report was there, so it is read again, with its question
  const before = at < 0 && seen ? chat.messages.findIndex((m) => thoroughIn(m) && (m.id === seen || seen.startsWith(`${m.id}/`))) : -1;
  const fresh = chat.messages.slice(before > 0 ? before - 1 : at + 1).filter(isNew);
  const last = fresh.at(-1);
  if (!last || !fresh.some((m) => m.role === "user" && wordsOf(m, reports))) return null;
  // the latest counts most, so when it is too much the beginning goes
  const parts: string[] = [];
  let room = MOST_AT_ONCE;
  for (const m of [...fresh].reverse()) {
    const words = wordsOf(m, reports);
    if (!words || (m.role !== "user" && m.role !== "assistant")) continue;
    const part = m.role === "user" ? `<said by="person">\n${cut(words, QUESTION)}\n</said>` : `<answered by="model">\n${cut(words, ANSWER)}\n</answered>`;
    if (part.length > room) break;
    room -= part.length;
    parts.unshift(part);
  }
  return parts.length ? { text: parts.join("\n"), upTo: markOf(last) } : null;
}

/** The next chat to learn from, and how long to wait for it. `mine` were answered in this tab, `active` is in front, `busy` are being answered. */
export function nextToLearn(
  chats: StoredChat[],
  graph: Graph,
  { mine, active, busy, now = Date.now(), pause = () => QUIET }: { mine: ReadonlySet<string>; active: string | null; busy: ReadonlySet<string>; now?: number; /** How long the one in front has to be quiet. */ pause?: (chat: StoredChat) => number },
): { chat: StoredChat; wait: number } | null {
  let best: { chat: StoredChat; wait: number } | null = null;
  const start = startOf(graph);
  for (const chat of chats) {
    if (chat.memory === false || chat.hidden || busy.has(chat.id) || chat.updatedAt < start) continue;
    const last = chat.messages.at(-1);
    if (!last || last.role !== "assistant" || graph.seen[chat.id] === markOf(last)) continue;
    const quiet = now - chat.updatedAt;
    const isWaiting = thoroughIn(last)?.report === undefined && !!thoroughIn(last); // for a yes to what it would read
    const wait = mine.has(chat.id) && !isWaiting ? (chat.id === active ? pause(chat) - quiet : 0) : LEFT - quiet;
    if (!best || wait < best.wait) best = { chat, wait: Math.max(0, wait) };
  }
  return best;
}
