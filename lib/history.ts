/**
 * Repair a chat's messages so the next send can't fail on them.
 *
 * The SDK re-validates the whole history on every send, so one empty message or
 * one tool call that never got its result blocks the chat for good. Failed or
 * stopped turns leave exactly those behind.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const INTERRUPTED = "Stopped before it finished.";

function repairPart(p: any): any | null {
  if (typeof p?.type !== "string") return null;
  if (!p.type.startsWith("tool-")) return p;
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
