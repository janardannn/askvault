/**
 * Keeps what we send inside the model's context window. OpenRouter holds no
 * state, so the whole history is resent each turn and has to be trimmed here.
 * The on-screen chat always stays complete.
 */

import { ensureCatalog, findModel } from "./catalog";
import { countTokens } from "./engine/parse";

/* eslint-disable @typescript-eslint/no-explicit-any */

const FALLBACK_CONTEXT = 32_000;
const TRIMMED = "[Result removed to save space. Call the tool again if you need it.]";

/** The same estimate as for notes, so a text counts the same before and after it was sent. */
export function estimateTokens(text: string): number {
  return countTokens(text ?? "");
}

/** For a picture that doesn't say how much it takes. */
const PICTURE = 1_600;

export function msgTokens(m: any): number {
  const all: any[] | null = Array.isArray(m?.content) ? m.content : null;
  // a step's reasoning is also attached to several of its parts, but the model reads it once
  const parts = all ? all.filter((p) => !isFile(p)).map(({ providerOptions: _, ...part }) => part) : m?.content;
  // looking at a picture has little to do with how long its address is. One in an answer isn't sent back
  const pictures = m?.role === "user" && all ? all.filter(isFile).map((p) => p.providerOptions?.askvault?.tokens || PICTURE) : [];
  return estimateTokens(typeof parts === "string" ? parts : JSON.stringify(parts ?? "")) + total(pictures) + 4; // small per-message overhead
}
const isFile = (part: any) => part?.type === "file";
const total = (sizes: number[]) => sizes.reduce((a, n) => a + n, 0);

/** Context length for a model (fallback 32000). */
export async function getContextLength(modelId: string): Promise<number> {
  await ensureCatalog();
  return cachedContextLength(modelId);
}

/** Best-effort context length without waiting, for the live context ring. */
export function cachedContextLength(modelId: string): number {
  return findModel(modelId)?.context ?? FALLBACK_CONTEXT;
}

/** Leave room for tools + the response. `most` is the person's own limit, or 0 for none. */
export function budgetFor(contextLength: number, most = 0): number {
  return Math.min(most || Infinity, Math.max(3000, Math.floor(contextLength * 0.65) - 1500));
}

/** Room is made this much of the budget at a time. */
const JUMP = 1 / 4;

export interface Fitted {
  messages: any[];
  dropped: number; // how many messages from the start were left out
  tokens: number; // what is left, roughly
}

/**
 * Leaves out the oldest part of a conversation that doesn't fit. Whole turns go
 * first (a turn starts at a user message), then the older tool results of the
 * turn where that is enough, so every tool call keeps a result. The latest turn
 * always stays, and so does its newest result, since the model is about to use it.
 *
 * What a provider has read before is only cheaper when a request starts exactly
 * like the last one. That is why room is made in jumps: until the next jump, the
 * same things stay out.
 */
export function fitToBudget(messages: any[], budget: number, sizes = messages.map(msgTokens)): Fitted {
  const tokens = total(sizes);
  if (tokens <= budget) return { messages, dropped: 0, tokens };

  const jump = budget * JUMP;
  const goal = Math.ceil((tokens - budget) / jump) * jump;
  const out = [...messages];
  let saved = 0;
  let start = 0; // of the oldest turn that is still here
  while (saved < goal) {
    const next = messages.findIndex((m, i) => i > start && m.role === "user");
    const end = next < 0 ? messages.length : next;
    const results = messages.flatMap((m, i) => (m.role === "tool" && i >= start && i < end ? [i] : []));
    if (next < 0) results.pop();
    const shorter = results
      .map((i) => ({ i, message: cleared(messages[i]) }))
      .map((r) => ({ ...r, saves: sizes[r.i] - msgTokens(r.message) }))
      .filter((r) => r.saves > 0);
    if (next < 0 || saved + total(shorter.map((r) => r.saves)) >= goal) {
      for (const { i, message, saves } of shorter) {
        if (saved >= goal) break;
        out[i] = message;
        saved += saves;
      }
      break;
    }
    saved += total(sizes.slice(start, end));
    start = end;
  }
  return { messages: out.slice(start), dropped: start, tokens: tokens - saved };
}

const cleared = (m: any) => ({
  ...m,
  content: m.content.map((p: any) =>
    p.type === "tool-result" ? { ...p, output: { type: "text", value: TRIMMED } } : p,
  ),
});
