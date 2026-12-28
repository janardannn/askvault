/**
 * Thorough inside a chat. The answer to such a question holds one part, which
 * says what to read and later which report came of it. The report itself is
 * kept once, in lib/reports.ts, so a new name or a rerun shows everywhere.
 */

import type { UIMessage } from "ai";
import type { Report, Scope } from "./analysis/types";
import type { Linked, QuestionMeta } from "./attach/types";
import type { StoredChat } from "./chats";
import { countTokens, fitting } from "./engine/parse";
import type { Filters, MessageMeta } from "./engine/protocol";

export const THOROUGH = "data-thorough";

export interface Thorough {
  scope: Scope;
  /** The notes that were linked to the question, to go back to after another scope. */
  linked?: string[];
  /** Ticked and unticked by hand, for as long as the reading hasn't started. */
  on?: string[];
  off?: string[];
  /** The filter to go back to while only linked notes are looked at. */
  limits?: Filters;
  /** The report. Missing until the reading starts. */
  report?: string;
}

export type FindReport = (id: string) => Report | null | undefined;

/** What a thorough answer holds, or null for any other message. */
export function thoroughIn(message: Pick<UIMessage, "parts"> | undefined): Thorough | null {
  const part = message?.parts?.find?.((p) => p?.type === THOROUGH) as unknown as { data?: Thorough } | undefined;
  return part?.data?.scope?.kind ? part.data : null; // a damaged one is like an answer without words
}

export const isThorough = (question: UIMessage | undefined) => (question?.metadata as Partial<QuestionMeta> | undefined)?.thorough === true;

/** The reports in these messages, oldest first. */
export const reportsIn = (messages: UIMessage[]): string[] => messages.flatMap((m) => thoroughIn(m)?.report ?? []);

/** The ones of these reports that no other chat shows. Two devices can each have gone on from the same one. */
export function onlyIn(chat: string, reports: string[], chats: StoredChat[] | null): string[] {
  const elsewhere = new Set(chats?.flatMap((c) => (c.id === chat ? [] : reportsIn(c.messages))));
  return reports.filter((r) => !elsewhere.has(r));
}

/** False for one that was damaged on disk. It is shown as that, and nothing is read from it. */
export const isWhole = ({ notes, markdown }: Report) => typeof markdown === "string" && Array.isArray(notes) && notes.every((n) => Array.isArray(n?.findings));

const answerWith = (id: string, data: Thorough, metadata: MessageMeta) => ({ id, role: "assistant", metadata, parts: [{ type: THOROUGH, data }] }) as unknown as UIMessage;

/** The same answer with other choices, or with its report. Both are about the vault that is open now. */
export const withThorough = (message: UIMessage, data: Thorough, vaultId?: string) =>
  answerWith(message.id, data, { ...(message.metadata as MessageMeta), ...(vaultId && { vaultId }) });

/**
 * These messages, with the reports that another copy of the chat has for them.
 * A copy from before a reading started must not take its report away.
 */
export function keepReports(messages: UIMessage[], other: UIMessage[] | undefined): UIMessage[] {
  if (!Array.isArray(messages) || !Array.isArray(other)) return messages; // imports weren't always checked
  const started = new Map(other.filter((m) => thoroughIn(m)?.report).map((m) => [m.id, m]));
  const isBehind = (m: UIMessage) => thoroughIn(m)?.report === undefined && thoroughIn(m) !== null && started.has(m.id);
  return messages.some(isBehind) ? messages.map((m) => (isBehind(m) ? started.get(m.id)! : m)) : messages;
}

/** A question for Thorough, and the answer that shows what it would read. */
export function thoroughTurn({ text, links }: { text: string; links?: Linked[] }, scope: Scope, filters: Filters, vaultId: string): [UIMessage, UIMessage] {
  const createdAt = new Date().toISOString();
  const metadata: QuestionMeta = { createdAt, filters, thorough: true, ...(links?.length && { links }) };
  const question = { id: crypto.randomUUID(), role: "user", metadata, parts: [{ type: "text", text }] } as UIMessage;
  const limits = Object.keys(filters).length > 0 && { limits: filters };
  return [question, answerWith(crypto.randomUUID(), { scope, ...(scope.kind === "notes" && { linked: scope.paths, ...limits }) }, { createdAt, vaultId })];
}

/**
 * A chat for a report that no chat has: made before Thorough was part of the chat, or its chat was deleted.
 * It has an id of its own, since two devices can each go on from the same report.
 */
export function chatFor({ id, title, question, scope = { kind: "relevant" }, model, vaultId, vaultLabel, createdAt }: Report, chatId: string): StoredChat {
  const made = new Date(createdAt).toISOString();
  const filters = (scope.kind !== "notes" && scope.filters) || {};
  return {
    id: chatId,
    title,
    model,
    vaultLabel,
    createdAt,
    updatedAt: createdAt,
    messages: [
      { id: `${id}-question`, role: "user", metadata: { createdAt: made, filters, thorough: true } satisfies QuestionMeta, parts: [{ type: "text", text: question }] },
      answerWith(`${id}-answer`, { scope, report: id }, { createdAt: made, vaultId }),
    ],
  };
}

// ---- what the model reads ----------------------------------------------------

const NOT_READY = "(This question was given to askvault's thorough mode, which reads whole notes and writes a report. There is no report yet.)";
const GONE = "(This question was answered with a report that isn't in this browser. It was deleted, or it hasn't been copied here yet.)";
const DAMAGED = "(This question was answered with a report that can't be read any more.)";
const CUT = "(The report goes on. The rest didn't fit here, but the user can read all of it.)";

export interface Around {
  /** The open vault. */
  vaultId: string;
  /** Tokens one report may take. */
  room: number;
}

// the same message for as long as nothing in it changes, since a lot is worked out once per message
const filled = new WeakMap<UIMessage, Map<number, { key: string; message: UIMessage }>>(); // by the room there was

/** The messages with each report as the text of its answer, for everything that reads what was said. */
export function withReports(messages: UIMessage[], find: FindReport, { vaultId, room }: Around): UIMessage[] {
  return messages.map((m) => {
    const thorough = thoroughIn(m);
    if (!thorough) return m;
    const found = thorough.report === undefined ? undefined : find(thorough.report);
    const report = found && isWhole(found) ? found : undefined;
    const words = report?.markdown.trim();
    const key = JSON.stringify([thorough.report, !!found, report && [report.updatedAt, words?.length, report.vaultId], vaultId]);
    const known = filled.get(m) ?? new Map<number, { key: string; message: UIMessage }>();
    if (known.get(room)?.key === key) return known.get(room)!.message;
    const part =
      report && words
        ? { type: "text", text: cutTo(words, room), providerMetadata: marksOf(report, vaultId) }
        : thorough.report === undefined || report
          ? { type: "text", text: NOT_READY }
          : { type: "text", text: found ? DAMAGED : GONE, providerMetadata: { askvault: { missing: true } } };
    const message = { ...m, parts: [part] } as UIMessage;
    filled.set(m, known.set(room, { key, message }));
    return message;
  });
}

/** For lib/history.ts, which holds a report back once one of its folders is left out, and for the check of quotes. */
const marksOf = ({ notes, vaultId, updatedAt, written = { first: 0, last: updatedAt } }: Report, open: string) => ({
  askvault: { paths: notes.flatMap((n) => (n.findings.length ? [n.path] : [])), cites: true, firstAt: written.first, writtenAt: written.last, ...(vaultId !== open && { elsewhere: true }) },
});

/** Up to the last paragraph that fits. */
function cutTo(text: string, room: number): string {
  if (countTokens(text) <= room) return text;
  const start = text.slice(0, fitting(text, Math.max(0, room - countTokens(CUT) - 1)));
  const end = Math.max(start.lastIndexOf("\n\n"), start.lastIndexOf("\n"));
  return `${(end > 0 ? start.slice(0, end) : start).trimEnd()}\n\n${CUT}`;
}
