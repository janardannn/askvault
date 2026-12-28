/**
 * Repair a chat's messages so the next send can't fail on them.
 *
 * The SDK re-validates the whole history on every send, so one empty message or
 * one tool call that never got its result blocks the chat for good. Failed or
 * stopped turns leave exactly those behind.
 */

import { asSchema, type ToolSet } from "ai";
import { fold, folderOf } from "./engine/filters";
import type { NoteList, NotePage, SectionHit } from "./engine/protocol";
import { isLeftOut, isMarkdown, type NoteContent, type SearchHit } from "./vault-browser";

/* eslint-disable @typescript-eslint/no-explicit-any */

const INTERRUPTED = "Stopped before it finished.";

function repairPart(p: any): any | null {
  if (typeof p?.type !== "string") return null;
  if (!p.type.startsWith("tool-") && p.type !== "dynamic-tool") return p;
  if (p.state === "input-streaming") return null; // its input is incomplete
  if (p.state === "input-available")
    return { ...p, state: "output-error", errorText: INTERRUPTED };
  return p;
}

const isContent = (p: any) =>
  p.type !== "step-start" && !(p.type === "text" && !p.text?.trim());

/** It says something or looked something up. An answer can also end while the model was still thinking. */
export const hasAnswer = (m: { parts: any[] }): boolean => m.parts.some((p) => (p.type === "text" ? !!p.text?.trim() : p.type.startsWith("tool-") || p.type === "dynamic-tool"));

const CUT_OFF = "(This answer was cut off before anything was written.)";

/**
 * An answer whose last step is only thoughts would be sent as an empty message,
 * which some companies refuse. Leaving the step out isn't safe either: then the
 * next question comes straight after what a tool returned.
 */
export function withLastWords<T>(message: T): T {
  const m = message as any;
  if (m.role !== "assistant") return message;
  const start = m.parts.map((p: any) => p.type).lastIndexOf("step-start") + 1;
  if (hasAnswer({ parts: m.parts.slice(start) })) return message;
  return { ...m, parts: [...m.parts.slice(0, start), { type: "text", text: CUT_OFF }] };
}

/** Returns the same array when nothing needed fixing. */
export function repairHistory<T>(messages: T[]): T[] {
  let changed = false;
  const out: T[] = [];
  for (const m of (messages ?? []) as any[]) {
    const parts = Array.isArray(m?.parts) ? m.parts : [];
    const fixed = parts.map(repairPart).filter(Boolean);
    // one that ran out of room still has to say so, and what it cost
    if (!fixed.some(isContent) && !(fixed.length && m.metadata?.cut)) {
      changed = true;
      continue;
    }
    if (fixed.length !== parts.length || fixed.some((p: any, i: number) => p !== parts[i])) {
      changed = true;
      out.push({ ...m, parts: fixed });
    } else out.push(m);
  }
  return changed ? out : messages;
}

/**
 * Rewrite tool calls from earlier versions of askvault as today's tools, for
 * sending only. The SDK refuses a history whose tool inputs don't fit, so a
 * call that can't be rewritten is left out. The saved chat keeps everything.
 */
export async function modernTools<T>(messages: T[], tools: ToolSet): Promise<T[]> {
  const out: any[] = [];
  for (const m of messages as any[]) {
    const parts: any[] = [];
    for (const old of m.parts ?? []) {
      const part = modernPart(old);
      if (!part.type?.startsWith("tool-") || (await fits(part, tools))) parts.push(part);
    }
    out.push({ ...m, parts });
  }
  return repairHistory(out) as T[];
}

async function fits(part: any, tools: ToolSet): Promise<boolean> {
  const tool = tools[part.type.slice(5)];
  if (!tool) return part.state === "output-error"; // the model made it up, and was told so
  if (part.state === "output-error") return true;
  const checked = await asSchema(tool.inputSchema).validate?.(part.input);
  return checked?.success !== false;
}

function modernPart(p: any): any {
  const done = p.state === "output-available";
  if (p.type === "tool-search_vault")
    return { ...p, type: "tool-search_notes", ...(done && Array.isArray(p.output) ? { output: p.output.flatMap(toSections).slice(0, 40) } : {}) };
  if (p.type === "tool-list_notes" && done && Array.isArray(p.output))
    return { ...p, output: { total: p.output.length, notes: p.output.slice(0, 100) } satisfies { total: number; notes: Partial<NoteList["notes"][0]>[] } };
  if (p.type === "tool-read_note" && done && "truncated" in Object(p.output)) {
    const { path, content, truncated, modifiedAt } = p.output as NoteContent;
    return { ...p, output: { path, content, page: 1, pages: truncated ? 2 : 1, modifiedAt } satisfies NotePage };
  }
  return p;
}

/** A note that only matched by name had no lines. */
const toSections = ({ path, matches }: SearchHit): Omit<SectionHit, "score" | "via">[] =>
  (matches?.length ? matches : [{ line: 1, text: "" }]).map(({ line, text }) => ({
    path, heading: "", startLine: line, endLine: line, text,
  }));

const LEFT_OUT = "This is in a folder the user has left out of askvault, so it can't be used.";
const LINK_LEFT_OUT = "The user linked something here from a folder they have left out of askvault, so it can't be used.\n";
const REPORT_LEFT_OUT = "(A report was here. It quotes notes in a folder the user has left out of askvault, so it can't be used.)";

const isGone = (path: unknown, folders: string[]) =>
  typeof path === "string" && [path, folderOf({ folder: path.trim() })].some((p) => isLeftOut(p, folders));

/** Whether a part is about notes in these folders. lib/attach/send.ts and lib/thorough.ts mark what each part is about. */
function isAbout(p: any, folders: string[], onlyElsewhere = false): boolean {
  const { paths, cites, elsewhere } = (p?.providerOptions ?? p?.providerMetadata)?.askvault ?? {};
  if (onlyElsewhere && !elsewhere) return false;
  return (Array.isArray(paths) && paths.some((path) => isGone(path, folders))) || (!!cites && namesFolder(p.text, folders));
}

/** The parts of a question, with a sentence in place of what was linked from these folders. */
const withoutLinked = (parts: any[], folders: string[], onlyElsewhere = false) =>
  // the line before a picture has the same marks, and becomes the sentence
  parts.flatMap((p) => (!isAbout(p, folders, onlyElsewhere) ? [p] : p.type === "file" ? [] : [{ type: "text", text: LINK_LEFT_OUT }]));

/** The same for a report, which is the text of its answer. */
const withoutReport = (p: any, folders: string[], onlyElsewhere = false) => (p?.type === "text" && isAbout(p, folders, onlyElsewhere) ? { type: "text", text: REPORT_LEFT_OUT } : p);

/** Whether a text has a path in one of these folders. One too many is better here than one too few. */
export function namesFolder(text: string, folders: string[]): boolean {
  const words = fold(text);
  return folders.map((f) => fold(folderOf({ folder: f }))).some((f) => f && words.includes(`${f}/`));
}

/**
 * What is about to be sent, without what was linked from these folders, and
 * without anything tools were asked or answered about notes in them. What the
 * person and the assistant wrote themselves stays.
 */
export function withoutLeftOut<T>(prompt: T[], folders: string[], anywhere: string[] = []): T[] {
  const gone = (path: unknown) => isGone(path, folders);
  /** For errors, and for inputs that aren't valid JSON: there a path always follows a quotation mark. */
  const quotes = (text: string) => [...text.matchAll(/"/g)].some(({ index }) => gone(text.slice(index + 1)));

  const names = ({ input, output }: any): boolean => {
    if (typeof input === "string") return quotes(input);
    if (typeof output?.value === "string" && output.type.startsWith("error")) return quotes(output.value);
    return (
      gone(output?.value?.path) ||
      Object.entries(input ?? {}).some(([key, v]) => gone(v) && (key === "path" || key === "folder" || isMarkdown(v as string)))
    );
  };
  const kept = (entry: any) => !gone(typeof entry === "string" ? entry : entry?.path);

  /** A list without its entries from these folders, and the totals without them too. */
  const shorten = (value: any): any => {
    if (Array.isArray(value)) return value.filter(kept);
    if (Array.isArray(value?.notes)) {
      const notes = value.notes.filter(kept);
      return { ...value, total: value.total - (value.notes.length - notes.length), notes };
    }
    if (Array.isArray(value?.hits)) {
      const hits = value.hits.filter(kept);
      const paths = new Set(value.hits.filter((h: any) => !kept(h)).map((h: any) => h.path));
      return { ...value, matches: value.matches - (value.hits.length - hits.length), notes: value.notes - paths.size, hits };
    }
    return value;
  };

  let hidden = new Set<string>(); // calls of the latest step, whose results come in the next message
  return (prompt as any[]).map((m, i) => {
    if (!Array.isArray(m.content)) return m;
    if (m.role === "user") return { ...m, content: withoutLinked(withoutLinked(m.content, folders), anywhere, true) };
    if (m.role === "assistant") {
      const results = prompt[i + 1] as any;
      const parts = [...m.content, ...(results?.role === "tool" ? results.content : [])];
      hidden = new Set(parts.filter(names).map((p) => p.toolCallId));
    }
    const content = m.content.map((p: any) => {
      if (p.type === "tool-call") return hidden.has(p.toolCallId) ? { ...p, input: {} } : p;
      if (p.type !== "tool-result") return withoutReport(p, folders);
      if (hidden.has(p.toolCallId)) return { ...p, output: { type: "text", value: LEFT_OUT } };
      return p.output.type === "json" ? { ...p, output: { ...p.output, value: shorten(p.output.value) } } : p;
    });
    return { ...m, content };
  });
}

/** The same for what a message about this vault has from another one, and nothing else in it. */
export function withoutLeftOutElsewhere<T>(message: T, folders: string[]): T {
  const m = message as any;
  return { ...m, parts: m.role === "user" ? withoutLinked(m.parts, folders, true) : m.parts.map((p: any) => withoutReport(p, folders, true)) };
}

/** The same for one saved question or answer, before it becomes part of a prompt. A question has been through `forModel`. */
export function messageWithoutLeftOut<T>(message: T, folders: string[]): T {
  const m = message as any;
  if (m.role === "user") return { ...m, parts: withoutLinked(m.parts, folders) };
  if (m.role !== "assistant") return message;
  const parts = m.parts.map((p: any) => {
    if (!p.type?.startsWith("tool-")) return withoutReport(p, folders);
    const { type, toolCallId, input = p.rawInput } = p; // a failed call may only have the raw one
    const output = p.state === "output-error" ? { type: "error-text", value: p.errorText ?? "" } : { type: "json", value: p.output };
    const [, result] = withoutLeftOut(
      [
        { role: "assistant", content: [{ type: "tool-call", toolCallId, input }] },
        { role: "tool", content: [{ type: "tool-result", toolCallId, output }] },
      ] as any[],
      folders,
    );
    const now = result.content[0].output;
    if (now.type === "text") return { type, toolCallId, state: "output-error", input: {}, errorText: now.value };
    return now.type === "json" ? { ...p, output: now.value } : p;
  });
  return { ...m, parts };
}
