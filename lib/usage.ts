/**
 * Client-side estimate of how much of a model's context the current chat is
 * using — drives the navbar context ring.
 *
 * It measures what would actually be SENT on the next turn, with the same
 * trimming as the agent (lib/context.ts). So the ring climbs as the chat grows
 * and dips by up to a quarter whenever older parts are left out.
 */

import type { UIMessage } from "ai";
import { forModel, withOldPictures } from "./attach/send";
import { findModel } from "./catalog";
import { budgetFor, cachedContextLength, fitToBudget, msgTokens } from "./context";

/* eslint-disable @typescript-eslint/no-explicit-any */

// So the ring doesn't read as empty on a brand-new chat. The budget already
// leaves room for all of the instructions and tools; lib/send-cost.ts counts them.
const SYSTEM_TOKENS = 240;

/** What the SDK makes of a message: one for each step of an answer, and one for the results of its tools. */
function asSent(m: any, sees: boolean, isOld: boolean): any[] {
  const parts = (Array.isArray(m?.parts) ? m.parts : []).filter(Boolean);
  if (m?.role !== "assistant") return [{ role: "user", content: m ? questionAsSent(m, parts, sees, isOld) : [] }];
  const steps: any[][] = [[]];
  for (const p of parts) {
    if (p.type === "step-start") steps.push([]);
    else steps.at(-1)!.push(p);
  }
  return steps
    .filter((step) => step.length)
    .flatMap((step) => {
      const results = step.filter(isTool).map(({ output, errorText, ...p }) => ({
        ...nameOf(p),
        type: "tool-result",
        output: output === undefined ? { type: "error-text", value: errorText } : { type: "json", value: output },
      }));
      const answer = { role: "assistant", content: step.map((p) => (isTool(p) ? { ...nameOf(p), type: "tool-call", input: p.input ?? p.rawInput } : said(p))) };
      return results.length ? [answer, { role: "tool", content: results }] : [answer];
    });
}

function allAsSent(messages: any[], sees: boolean): any[] {
  const old = withOldPictures(messages);
  return messages.flatMap((m) => asSent(m, sees, old.has(m?.id)));
}

// measured on every bit of an answer that comes in, while questions with long notes and pictures stay the same
const questions = new WeakMap<object, { sees: boolean; isOld: boolean; content: any[] }>();
function questionAsSent(m: UIMessage, parts: any[], sees: boolean, isOld: boolean): any[] {
  let made = questions.get(m);
  if (made?.sees !== sees || made.isOld !== isOld) questions.set(m, (made = { sees, isOld, content: forModel({ ...m, parts }, { sees, isOld }).parts.map(said) }));
  return made.content;
}

const isTool = (p: any) => !!p.toolCallId;
const nameOf = (p: any) => ({ toolCallId: p.toolCallId, toolName: p.toolName ?? String(p.type).replace(/^tool-/, "") });
const said = ({ type, text, providerMetadata }: any) => ({ type, text, providerOptions: providerMetadata });

export interface CtxUsage {
  used: number; // estimated tokens sent next turn
  budget: number; // compaction budget for the model
  window: number; // model's full context length
  pct: number; // used / budget, 0–100 (clamped)
}

/** How much of a chat goes along with a question of `next` tokens. */
export type ChatSize = (next: number) => { tokens: number; trimmed: boolean };

/** Measures the chat once, so that asking for every letter that is typed costs nothing. */
export function sizeOfChat(messages: UIMessage[], model: string, most = 0): ChatSize {
  const budget = budgetFor(cachedContextLength(model), most);
  const sees = !!findModel(model)?.sees;
  const all = allAsSent(messages, sees);
  const sizes = all.map(msgTokens);
  const whole = sizes.reduce((a, n) => a + n, 0);
  return (next) => {
    if (whole + next <= budget) return { tokens: whole, trimmed: false };
    // the question is a turn of its own, and always goes
    const { tokens } = fitToBudget([...all, { role: "user", content: "" }], budget, [...sizes, next]);
    return { tokens: Math.max(0, tokens - next), trimmed: tokens < whole + next };
  };
}

/** Estimate the tokens sent next turn for `model`. `most` is the person's own limit, or 0 for none. */
export function contextUsage(messages: any[], model: string, most = 0): CtxUsage {
  const window = cachedContextLength(model);
  const budget = budgetFor(window, most);
  const sees = !!findModel(model)?.sees;
  const used = SYSTEM_TOKENS + fitToBudget(allAsSent(Array.isArray(messages) ? messages : [], sees), budget).tokens;
  const pct = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;
  return { used, budget, window, pct };
}

/** Compact token label: 1240 -> "1.2k", 24000 -> "24k". */
export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return `${Math.round(n)}`;
}
