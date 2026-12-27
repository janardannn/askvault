/** The one place thorough mode talks to a model, and what each kind of failure means for a run. */

import { generateText } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { labelFor } from "../catalog";
import { isPrivacyRefusal } from "../errors";

export interface AskRequest {
  task: "read" | "combine" | "write";
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
  signal: AbortSignal;
}

export interface AskReply {
  text: string;
  input: number; // tokens
  output: number;
  cost: number | null; // US dollars, as reported by OpenRouter
  truncated: boolean;
}

export type Ask = (request: AskRequest) => Promise<AskReply>;

const TIMEOUT = 180_000;

export function openRouterAsk(deps: { getApiKey: () => string; allowTraining: () => boolean }): Ask {
  return async ({ model, system, prompt, maxTokens, signal }) => {
    const openrouter = createOpenRouter({ apiKey: deps.getApiKey(), appName: "askvault" });
    const result = await generateText({
      model: openrouter(model, {
        provider: { data_collection: deps.allowTraining() ? "allow" : "deny" },
        usage: { include: true },
      }),
      system,
      prompt,
      maxOutputTokens: maxTokens,
      maxRetries: 0, // a run decides itself when to wait and when to stop
      abortSignal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]),
    });
    const reported = (result.providerMetadata?.openrouter?.usage as { cost?: unknown } | undefined)?.cost;
    return {
      text: result.text,
      input: result.usage.inputTokens ?? 0,
      output: result.usage.outputTokens ?? 0,
      cost: typeof reported === "number" ? reported : null,
      truncated: result.finishReason === "length",
    };
  };
}

export interface Problem {
  /**
   * halt: every note would fail the same way, so stop the run.
   * busy: wait, then carry on.
   * flaky: worth another try.
   * note: only this request is affected.
   */
  kind: "halt" | "busy" | "flaky" | "note";
  message: string; // written for the user
  /** This model can't be used for now, so the run may continue with another. */
  model: boolean;
  wait?: number; // ms, when OpenRouter says how long
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function problemWith(err: unknown, model: string): Problem {
  const e = err as any;
  const status: number | undefined = e?.statusCode ?? e?.status ?? e?.data?.error?.code;
  const text = `${e?.message ?? err} ${e?.responseBody ?? ""}`.toLowerCase();
  const name = labelFor(model);
  const problem = (kind: Problem["kind"], message: string, more: Partial<Problem> = {}): Problem => ({
    kind, message, model: false, ...more,
  });

  if (isPrivacyRefusal(err))
    return problem(
      "halt",
      `${name} has no provider that promises not to train on your notes. Choose another model, or allow training in Settings, then continue.`,
      { model: true },
    );
  if (status === 401)
    return problem("halt", "OpenRouter rejected your key. Replace it in Settings, then continue.");
  if (status === 403 && /limit exceeded/.test(text))
    return problem("halt", "Your OpenRouter key has reached its spending limit. Raise it at openrouter.ai/keys, then continue.");
  if (status === 402)
    return problem("halt", "Your OpenRouter credit has run out. Add credit at openrouter.ai/credits, then continue.");
  if (status === 429) {
    if (/per[- ]day|daily/.test(text))
      return problem("halt", "Today's free requests are used up. Continue tomorrow, or choose a paid model.", { model: true });
    return problem("busy", `${name} is too busy right now. Continue in a few minutes.`, {
      wait: retryAfter(e?.responseHeaders),
    });
  }
  if (status === 404 || /no endpoints found|no allowed providers|not a valid model/.test(text))
    return problem("halt", `${name} isn't available right now. Choose another model, then continue.`, { model: true });
  if (status === 408 || (status !== undefined && status >= 500))
    return problem("flaky", `${name} had a problem answering.`);
  if (e?.name === "TimeoutError" || /timed? ?out/.test(text))
    return problem("flaky", `${name} took too long to answer.`);
  if (/failed to fetch|cannot connect|load failed|network/.test(text))
    return problem("busy", "Couldn't reach OpenRouter. Check your connection, then continue.");
  if (/context length|too many tokens|too long/.test(text))
    return problem("note", `This was too long for ${name}.`);
  return problem("note", `${name} couldn't answer${status ? ` (error ${status})` : ""}.`);
}

function retryAfter(headers: Record<string, string> | undefined): number | undefined {
  const seconds = Number(headers?.["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}
