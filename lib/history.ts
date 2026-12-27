/**
 * Repair a chat's messages so the next send can't fail on them.
 *
 * The SDK re-validates the whole history on every send, so one empty message or
 * one tool call that never got its result blocks the chat for good. Failed or
 * stopped turns leave exactly those behind.
 */

import { asSchema, type ToolSet } from "ai";
import type { NoteList, NotePage, SectionHit } from "./engine/protocol";
import type { NoteContent, SearchHit } from "./vault-browser";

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

/** Returns the same array when nothing needed fixing. */
export function repairHistory<T>(messages: T[]): T[] {
  let changed = false;
  const out: T[] = [];
  for (const m of (messages ?? []) as any[]) {
    const parts = Array.isArray(m?.parts) ? m.parts : [];
    const fixed = parts.map(repairPart).filter(Boolean);
    if (!fixed.some(isContent)) {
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
  if (!tool) return false;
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
