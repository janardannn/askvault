/** What a question will cost to send, worked out before it is sent. */

import { holderOf } from "./caching";
import { findModel, pricesFor, type CatalogModel } from "./catalog";
import { estimateTokens } from "./context";
import type { MemorySize } from "./memory/recall";
import type { Reuse } from "./settings";
import type { ChatSize } from "./usage";
import { WEB_PRICE } from "./web-search";

/** askvault's instructions and what its tools can do, which go along with every request. A test holds these to what is really sent. */
export const FIXED_TOKENS = 2_400;
/** The same for web search, while it is on. */
export const WEB_FIXED_TOKENS = 380;
/** An answer of about 400 words. */
const ANSWER_TOKENS = 550;

export interface SendCost {
  question: number; // tokens, like the next five
  linked: number;
  /** From the memory. `isMost` when it can also be less. */
  memory: number;
  isMost: boolean;
  chat: number; // of the chat so far, as much as is still sent
  fixed: number;
  total: number;
  /** Older parts of the chat stay out, since not all of it fits. */
  trimmed: boolean;
  /** US dollars for sending all of it once, or null when the price isn't known. */
  cost: number | null;
  /** That has what the company charges for holding the text in it. */
  holds: boolean;
  /** The same when the company still holds the chat from the last question, or null when there is nothing to hold or no such price. */
  again: number | null;
  /** What an answer of about 400 words adds. */
  answer: number | null;
  /** What each web search adds, or 0 when it is off. */
  search: number;
  /** It is so long that the model charges more for each token, from this many tokens on. */
  above: number | null;
}

export interface ToSend {
  model: string;
  text: string;
  /** Tokens of the pieces that are linked. */
  linked: number;
  /** What goes along from the memory, or null when it isn't used. */
  memory: MemorySize | null;
  /** The chat so far, or null when there is none. */
  chat: ChatSize | null;
  /** The person's own instructions. */
  extra: string;
  web: boolean;
  /** Whether companies are asked to hold what they read. */
  reuse: Reuse;
}

/** How many times the usual price it costs to send text that is then held. */
function holdingRate(model: CatalogModel, reuse: Reuse): number {
  const holder = holderOf(model.id);
  if (!holder || reuse === "off" || !model.holding || !model.inCost) return 1;
  const { short, long } = model.holding;
  // OpenAI's price for 12 hours isn't in the list; its guide says 2.5 times
  const price = reuse === "short" ? short : (long ?? (holder === "openai" ? model.inCost * 2.5 : short));
  return Math.max(1, price / model.inCost);
}

export function sendCost({ model, text, linked, memory, chat, extra, web, reuse }: ToSend): SendCost {
  const question = estimateTokens(text.trim());
  const fixed = FIXED_TOKENS + (web ? WEB_FIXED_TOKENS : 0) + estimateTokens(extra.trim());
  const recalled = memory?.tokens ?? 0;
  const sent = chat?.(question + linked + recalled) ?? { tokens: 0, trimmed: false };
  const total = question + linked + recalled + sent.tokens + fixed;
  const sizes = { question, linked, memory: recalled, isMost: !!memory?.isMost, chat: sent.tokens, fixed, total, trimmed: sent.trimmed, search: web ? WEB_PRICE : 0 };
  const known = findModel(model);
  if (!known) return { ...sizes, cost: null, holds: false, again: null, answer: null, above: null };

  const { inCost, outCost, above } = pricesFor(known, total);
  const rate = holdingRate(known, reuse);
  const isHeld = sent.tokens > 0 && !sent.trimmed && reuse !== "off" && known.held !== undefined && known.held < known.inCost;
  const before = sent.tokens + fixed;
  return {
    ...sizes,
    cost: (total * inCost * rate) / 1e6,
    holds: rate > 1,
    again: isHeld ? (before * inCost * (known.held! / known.inCost) + (total - before) * inCost * rate) / 1e6 : null,
    answer: (ANSWER_TOKENS * outCost) / 1e6,
    above,
  };
}

/** What one request used, as OpenRouter reported it. */
export interface Used {
  input: number;
  output: number;
  /** The parts of `input` that were still held, and that are held from now on. */
  cached?: number;
  written?: number;
  /** What the company behind the model charges for each side, when OpenRouter says so. */
  charged?: { input: number; output: number };
}

/**
 * How much of the price of a request was for what was sent, from 0 to 1. The
 * bill is one number, so this goes by the company's own two, or else by the
 * prices in the catalogue. null when neither is known.
 */
export function inputShare(model: string, { input, output, cached = 0, written = 0, charged }: Used): number | null {
  const share = (sent: number, answered: number) => (sent + answered > 0 ? sent / (sent + answered) : null);
  if (charged && charged.input >= 0 && charged.output >= 0 && charged.input + charged.output > 0) return share(charged.input, charged.output);
  if (!output) return 1;
  if (!input) return 0;
  const known = findModel(model);
  if (!known) return null;
  const { inCost, outCost } = pricesFor(known, input);
  const [held, holding] = known.inCost ? [(known.held ?? known.inCost) / known.inCost, (known.holding?.short ?? known.inCost) / known.inCost] : [1, 1];
  const fresh = Math.max(0, input - cached - written);
  return share(inCost * (fresh + cached * held + written * holding), output * outCost);
}
