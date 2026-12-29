/** Turn raw model and network errors into something a person can act on. */

import { AUTO_FREE, labelFor } from "./catalog";
import { serverProblem } from "./problem";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * An answer that arrived but is of no use:
 * - garbled: a tool call or other markup in place of words
 * - empty: it ended without a word
 * - broken: the connection ended, or a server in between sent a page of its own
 * - halfway: the same, after a part of the answer was shown
 * - filtered: the company's content filter stopped it
 * - too-long: askvault's server had to end it, and would the next time as well
 */
export class BadAnswer extends Error {
  constructor(
    readonly kind: "garbled" | "empty" | "broken" | "halfway" | "filtered" | "too-long",
    override readonly cause?: unknown,
  ) {
    super(kind === "too-long" ? "The answer took too long." : `The answer was ${kind}.`);
    this.name = "BadAnswer";
  }
}

/** The SDK wraps an error that came back at every try. */
const unwrapped = (err: any): any => err?.lastError ?? err;

/** The full raw error, for the "show details" expander. */
export function rawError(err: unknown): string {
  const e = unwrapped(err);
  if (!e) return "Unknown error";
  const segs: string[] = [];
  if (e.name || e.message) segs.push(`${e.name ?? "Error"}: ${withoutPage(e.message ?? "")}`.trim());
  if (e instanceof BadAnswer && e.cause) return [...segs, typeof e.cause === "string" ? `Received: ${withoutPage(e.cause)}` : rawError(e.cause)].join("\n\n");
  const body = e.responseBody ?? e.cause?.responseBody ?? e.data ?? (e.stack ? undefined : e);
  if (body) segs.push("Response: " + withoutPage(typeof body === "string" ? body : JSON.stringify(body, null, 2)));
  if (e.stack) segs.push(withoutPage(String(e.stack)));
  return segs.join("\n\n") || String(err);
}

/** An error page is long and says little more than its title. */
const withoutPage = (text: string) =>
  text.replace(/<(!doctype html|html)\b[\s\S]*?(<\/html>|$)/gi, (page) => `[a web page${title(page) && `, titled “${title(page)}”`}]`);
const title = (page: string) => /<title[^>]*>([\s\S]*?)<\/title>/i.exec(page)?.[1].trim() ?? "";

type Read = ReturnType<typeof read>;

function read(err: unknown) {
  const e = unwrapped(err);
  let body = e?.responseBody ?? e?.data ?? e?.cause?.responseBody;
  try {
    if (typeof body === "string") body = JSON.parse(body);
  } catch {
    body = null; // not JSON
  }
  // one that comes in the middle of an answer is the bare object
  const given = body?.error ?? body ?? (e instanceof Error ? null : e);
  const code = e?.statusCode ?? e?.status ?? e?.cause?.statusCode ?? given?.code;
  const status: number | undefined = Number.isInteger(Number(code ?? NaN)) ? Number(code) : undefined;
  // OpenRouter often says only that the company returned an error, and has its words next to that
  const providerMsg = sentence(given?.metadata?.raw) || sentence(given?.message);
  const text = `${status ?? ""} ${providerMsg} ${e?.message ?? String(err ?? "")}`.toLowerCase();
  return { status, providerMsg, text };
}

const LONGEST_SENTENCE = 240;
/** What a provider says about an error, if a person can read it. Never markup or a page. */
function sentence(said: unknown): string {
  let words: any = said;
  try {
    const inner = typeof said === "string" ? JSON.parse(said) : said;
    words = inner?.error?.message ?? inner?.message ?? inner?.error ?? inner?.detail ?? said;
  } catch {
    /* plain words */
  }
  if (typeof words !== "string" || /<[a-z!/][^>]*>/i.test(words) || /^\s*[[{]/.test(words) || /provider returned error/i.test(words)) return "";
  const short = words.replace(/\s+/g, " ").trim();
  return short.length > LONGEST_SENTENCE ? `${short.slice(0, LONGEST_SENTENCE).trimEnd()}…` : short;
}

const isUsedUp = ({ text }: Read) => /per-day|per day|daily limit/.test(text);
/** It also says how much credit would raise the limit, and isn't about credit. */
const isFreeUsedUp = (e: Read) => isUsedUp(e) && /free/.test(e.text);

/** Whether an answer only ended because the connection did. 504 comes from the server in between, when it hasn't begun yet. */
export function wasCutOff(err: unknown): boolean {
  const e = unwrapped(err);
  if (e instanceof BadAnswer) return e.kind === "broken";
  const { status } = read(e);
  return e?.name !== "AbortError" && (!status || status === 504);
}

/** Whether the same question may well be answered the next time. */
export function worthAnotherTry(err: unknown): boolean {
  const e = unwrapped(err);
  if (e?.name === "AbortError") return false;
  if (e instanceof BadAnswer) return e.kind !== "filtered" && e.kind !== "too-long";
  if (isPrivacyRefusal(e)) return false;
  const own = serverProblem(e);
  if (own) return ["offline", "too-often", "failed", "database"].includes(own.code);
  const seen = read(e);
  if (seen.status !== undefined && seen.status >= 400) return [408, 409, 425, 429].includes(seen.status) ? !isUsedUp(seen) : seen.status >= 500;
  return !isKeyProblem(seen) && !isCreditProblem(seen) && !isMissing(seen);
}

const WAITS = [1_000, 4_000]; // before the second try, and before the third
const LONGEST_WAIT = 20_000;

/** How long to wait after try number `n`, in milliseconds. null when the provider asks for more than anyone would sit through. */
export function waitFor(err: unknown, n: number): number | null {
  const e = unwrapped(err);
  if (e instanceof BadAnswer) return 0;
  const headers = e?.responseHeaders ?? {};
  const asked = [Number(headers["retry-after-ms"] ?? NaN), Number(headers["retry-after"] ?? NaN) * 1000].find((ms) => ms >= 0);
  if (asked === undefined) return WAITS[Math.min(n, WAITS.length) - 1];
  return asked > LONGEST_WAIT ? null : asked;
}

/** No provider for this model accepts the "don't train on my data" rule. */
export function isPrivacyRefusal(err: unknown): boolean {
  return /data policy|data_collection|privacy settings/.test(read(err).text);
}

const isKeyProblem = ({ status, text }: Read) =>
  status === 401 || /\b401\b|unauthor|invalid api key|no auth|user not found/.test(text);
const isCreditProblem = ({ status, text }: Read) =>
  status === 402 || /\b402\b|insufficient|credit|payment|requires more/.test(text);
const isMissing = ({ status, text }: Read) =>
  status === 404 || /\b404\b|no endpoints|no allowed providers|not found/.test(text);

/** The settings where an error can be fixed, if there are any. */
export function settingsFor(err: unknown, model: string): "key" | "models" | undefined {
  const own = serverProblem(unwrapped(err));
  if (own) return own.code === "no-key" ? "key" : undefined;
  if (model === AUTO_FREE) return undefined;
  if (isPrivacyRefusal(err)) return "models";
  if (unwrapped(err) instanceof BadAnswer) return undefined;
  const e = read(err);
  if (isFreeUsedUp(e)) return "models";
  if (isKeyProblem(e) || isCreditProblem(e)) return "key";
  return isMissing(e) ? "models" : undefined;
}

export function explainError(err: unknown, model: string): string {
  const e = read(err);
  const { status, providerMsg, text } = e;
  const name = labelFor(model);
  const isFree = model.endsWith(":free");

  const bad = unwrapped(err);
  if (bad instanceof BadAnswer)
    switch (bad.kind) {
      case "garbled":
        return `${name} wrote code instead of an answer, also when askvault asked again. Some models can't work with notes reliably. Retry, or choose another model.`;
      case "empty":
        return `${name} sent back nothing, also when askvault asked again. Retry, or choose another model.`;
      case "broken":
        return `The connection to ${name} kept breaking off before there was an answer. Retry, or choose another model.`;
      case "halfway":
        return `The connection to ${name} broke off, so this answer isn't finished. Retry to get a whole one.`;
      case "filtered":
        return `The content filter of the company behind ${name} stopped this answer. Choose another model, or ask in another way.`;
      case "too-long":
        return `${name} took longer than the 5 minutes askvault's server can wait for one step. Choose a lower thinking effort, or a faster model.`;
    }
  const own = serverProblem(bad);
  if (own) return own.message;
  if (model === AUTO_FREE)
    return "The model list hasn't loaded yet. Check your connection and retry, or choose a model at the top.";
  if (isPrivacyRefusal(err))
    return `${name} has no provider that promises not to train on your data, so your message wasn't answered. Choose another model, or allow training in Settings.`;
  if (isFreeUsedUp(e)) return "Today's free questions on your OpenRouter account are used up. Choose a low-cost model, or try again tomorrow.";
  if (isKeyProblem(e))
    return "OpenRouter rejected your key. It may have been changed or revoked. You can replace it in Settings.";
  // it reserves the price of the longest possible answer, so a small credit can be too little for one
  if (/fewer max_tokens/.test(text))
    return `Your OpenRouter credit doesn't cover the longest answer ${name} may write. Add credit at openrouter.ai/credits, or choose a lower “Longest answer” under Settings, Advanced.`;
  if (isCreditProblem(e))
    return `Your OpenRouter credit has run out for ${name}. Add credit at openrouter.ai/credits${isFree ? "" : ", or choose a free model"}.`;
  if (status === 429 || /\b429\b|rate.?limit|too many/.test(text))
    return isFree
      ? "This free model is busy right now. Wait a moment and retry, or choose a low-cost model."
      : "OpenRouter is limiting requests. Wait a moment, then retry.";
  if (isMissing(e))
    return `${name} isn't available right now. Choose another model.`;
  if (/failed to fetch|load failed|network|connection|timeout|cors/.test(text))
    return "Couldn't reach OpenRouter. Check your connection and retry.";
  if (status && status >= 500) return `The company behind ${name} has a problem right now${providerMsg ? `: ${providerMsg.replace(/[.!]*$/, "")}` : ""}. Retry in a minute, or choose another model.`;
  if (providerMsg) return `${name}: ${providerMsg}`;
  if (status) return `${name} failed (HTTP ${status}). Retry, or choose another model.`;
  return `Couldn't get an answer from ${name}. Retry, or choose another model.`;
}
