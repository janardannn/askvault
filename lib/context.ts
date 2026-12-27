/**
 * Keeps what we send inside the model's context window. OpenRouter holds no
 * state, so the whole history is resent each turn and has to be trimmed here.
 * The on-screen chat always stays complete.
 */

import { ensureCatalog, findModel } from "./catalog";

/* eslint-disable @typescript-eslint/no-explicit-any */

const FALLBACK_CONTEXT = 32_000;
const TRIMMED = "[Result removed to save space. Call the tool again if you need it.]";

/** ~4 chars per token is a good cross-model estimate. */
export function estimateTokens(text: string): number {
  return Math.ceil((text?.length ?? 0) / 4);
}

function msgTokens(m: any): number {
  const content =
    typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? "");
  return estimateTokens(content) + 4; // small per-message overhead
}
const sizeOf = (ms: any[]) => ms.reduce((a, m) => a + msgTokens(m), 0);

/** Context length for a model (fallback 32000). */
export async function getContextLength(modelId: string): Promise<number> {
  await ensureCatalog();
  return cachedContextLength(modelId);
}

/** Best-effort context length without waiting, for the live context ring. */
export function cachedContextLength(modelId: string): number {
  return findModel(modelId)?.context ?? FALLBACK_CONTEXT;
}

/** Leave room for tools + the response. */
export function budgetFor(contextLength: number): number {
  return Math.max(3000, Math.floor(contextLength * 0.65) - 1500);
}

/**
 * Drop the oldest whole turns (a turn starts at a user message) until the rest
 * fits. Whole turns keep every tool call next to its result. The latest turn is
 * always kept.
 */
export function compactModelMessages(
  messages: any[],
  budget: number,
): { messages: any[]; dropped: number } {
  if (!Array.isArray(messages) || sizeOf(messages) <= budget)
    return { messages, dropped: 0 };

  const turns: any[][] = [];
  for (const m of messages) {
    if (m.role === "user" || turns.length === 0) turns.push([]);
    turns[turns.length - 1].push(m);
  }
  const kept: any[][] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const size = sizeOf(turns[i]);
    if (kept.length > 0 && used + size > budget) break;
    kept.unshift(turns[i]);
    used += size;
  }
  const out = kept.flat();
  return { messages: out, dropped: messages.length - out.length };
}

/**
 * Same, then clear older tool results if one long turn is still too big. The
 * newest result always stays, since the model is about to use it.
 */
export function fitToBudget(
  messages: any[],
  budget: number,
): { messages: any[]; dropped: number } {
  const { messages: kept, dropped } = compactModelMessages(messages, budget);
  if (sizeOf(kept) <= budget) return { messages: kept, dropped };

  const out = [...kept];
  const tools = out.flatMap((m, i) => (m.role === "tool" ? [i] : [])).slice(0, -1);
  for (const i of tools) {
    if (sizeOf(out) <= budget) break;
    out[i] = {
      ...out[i],
      content: out[i].content.map((p: any) =>
        p.type === "tool-result" ? { ...p, output: { type: "text", value: TRIMMED } } : p,
      ),
    };
  }
  return { messages: out, dropped };
}
