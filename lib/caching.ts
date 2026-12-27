/**
 * Has providers reuse what they read before, so that the start of a chat isn't
 * paid for in full at every step. How to ask for that differs by model:
 * https://openrouter.ai/docs/guides/best-practices/prompt-caching
 */

import { findModel } from "./catalog";
import type { Reuse } from "./settings";

/* eslint-disable @typescript-eslint/no-explicit-any */

const KEEP = { type: "ephemeral" as const };

/**
 * Whose rules for holding text a model follows, or null when it does so by
 * itself, or not at all. OpenAI and Alibaba charge for it on the models that
 * can be told what to do; Alibaba reuses only what is marked.
 */
export function holderOf(model: string): "claude" | "openai" | "qwen" | null {
  if (model.startsWith("anthropic/")) return "claude";
  if (!findModel(model)?.paidStorage) return null;
  return model.startsWith("openai/") ? "openai" : model.startsWith("qwen/") ? "qwen" : null;
}

const DONT_HOLD = { prompt_cache_options: { mode: "explicit" } };

/** An id made by askvault. One from an imported chat could say anything. */
const RANDOM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Settings for a request in a chat. */
export function forChat(model: string, chatId = "", reuse: Reuse = "short") {
  const holder = holderOf(model);
  const body = {
    // OpenRouter then stays with the company that already holds the conversation
    ...(reuse !== "off" && RANDOM_ID.test(chatId) ? { session_id: chatId } : {}),
    ...(holder === "openai" && reuse === "off" ? DONT_HOLD : {}),
    ...(holder === "openai" && reuse === "long" ? { prompt_cache_options: { ttl: "12h" } } : {}),
  };
  return {
    ...(Object.keys(body).length ? { extraBody: body } : {}),
    ...(holder === "claude" && reuse !== "off" ? { cache_control: reuse === "long" ? { ...KEEP, ttl: "1h" as const } : KEEP } : {}),
  };
}

/** Marks the end of what is sent, for the models that need it. */
export function marked<T>(prompt: T[], model: string): T[] {
  const last = prompt.at(-1) as any;
  const part = last?.content?.at?.(-1);
  if (holderOf(model) !== "qwen" || typeof part !== "object") return prompt;
  const providerOptions = { ...part.providerOptions, openrouter: { ...part.providerOptions?.openrouter, cacheControl: KEEP } };
  return [...prompt.slice(0, -1), { ...last, content: [...last.content.slice(0, -1), { ...part, providerOptions }] }];
}

/**
 * An input that isn't an object is sent as {} during an answer, but the way it
 * was with the next question. Some providers refuse the chat for it as well.
 */
export function withProperInputs<T>(prompt: T[]): T[] {
  const isOdd = (p: any) => p.type === "tool-call" && (typeof p.input !== "object" || !p.input || Array.isArray(p.input));
  return (prompt as any[]).map((m) =>
    m.role === "assistant" && m.content.some(isOdd)
      ? { ...m, content: m.content.map((p: any) => (isOdd(p) ? { ...p, input: {} } : p)) }
      : m,
  );
}

/** For a request that is never repeated: some OpenAI models charge extra for keeping it, unless told not to. */
export function forOnce(model: string) {
  return holderOf(model) === "openai" ? DONT_HOLD : {};
}
