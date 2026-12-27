/** Turn raw model and network errors into something a person can act on. */

import { AUTO_FREE, labelFor } from "./catalog";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** The full raw error, for the "show details" expander. */
export function rawError(err: unknown): string {
  const e = err as any;
  if (!e) return "Unknown error";
  const segs: string[] = [];
  if (e.name || e.message) segs.push(`${e.name ?? "Error"}: ${e.message ?? ""}`.trim());
  const body = e.responseBody ?? e.cause?.responseBody ?? e.data;
  if (body)
    segs.push("Response: " + (typeof body === "string" ? body : JSON.stringify(body, null, 2)));
  if (e.stack) segs.push(String(e.stack));
  return segs.join("\n\n") || String(err);
}

type Read = ReturnType<typeof read>;

function read(err: unknown) {
  const e = err as any;
  const status: number | undefined =
    e?.statusCode ?? e?.status ?? e?.cause?.statusCode ?? e?.data?.error?.code;
  let providerMsg = "";
  try {
    const body = e?.responseBody ?? e?.data ?? e?.cause?.responseBody;
    const parsed = typeof body === "string" ? JSON.parse(body) : body;
    providerMsg = parsed?.error?.message ?? parsed?.message ?? "";
  } catch {
    /* not JSON */
  }
  const text = `${status ?? ""} ${providerMsg} ${e?.message ?? String(err ?? "")}`.toLowerCase();
  return { status, providerMsg, text };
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
  if (model === AUTO_FREE) return undefined;
  if (isPrivacyRefusal(err)) return "models";
  const e = read(err);
  if (isKeyProblem(e) || isCreditProblem(e)) return "key";
  return isMissing(e) ? "models" : undefined;
}

export function explainError(err: unknown, model: string): string {
  const e = read(err);
  const { status, providerMsg, text } = e;
  const name = labelFor(model);
  const isFree = model.endsWith(":free");

  if (model === AUTO_FREE)
    return "The model list hasn't loaded yet. Check your connection and retry, or choose a model at the top.";
  if (isPrivacyRefusal(err))
    return `${name} has no provider that promises not to train on your data, so your message wasn't answered. Choose another model, or allow training in Settings.`;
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
  if (providerMsg) return `${name}: ${providerMsg}`;
  if (status) return `${name} failed (HTTP ${status}). Retry, or choose another model.`;
  return `Couldn't get an answer from ${name}. Retry, or choose another model.`;
}
