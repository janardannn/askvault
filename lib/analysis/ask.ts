/** The one place thorough mode talks to a model, and what each kind of failure means for a run. */

import { streamText } from "ai";
import { forOnce } from "../caching";
import { findModel, labelFor } from "../catalog";
import { isPrivacyRefusal, settingsFor } from "../errors";
import type { Effort } from "../models";
import { openRouter } from "../openrouter";
import { serverProblem } from "../problem";
import { askOpenRouter } from "../remote";
import { tokensOf } from "./plan";

export interface AskRequest {
  task: "read" | "combine" | "write";
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
  signal: AbortSignal;
  /** JSON schema for the answer. Not every model can be held to one, so the prompt has to describe it too. */
  schema?: object;
  /** How long the model may think first. Missing leaves it to the model. */
  effort?: Effort;
}

export interface AskReply {
  text: string;
  input: number; // tokens
  output: number;
  cost: number | null; // US dollars, as reported by OpenRouter
  truncated: boolean;
}

/**
 * Rejects with `Unfinished` when a request fails after it was sent, and with
 * `FormRefused` when the same request is worth sending again straight away.
 */
export type Ask = (request: AskRequest) => Promise<AskReply>;

/** An answer that broke or was given up on. What arrived until then may have to be paid for. */
export class Unfinished extends Error {
  constructor(
    readonly reply: AskReply,
    override readonly cause: unknown,
  ) {
    super("The answer never finished.");
  }
}

/** The model takes no schema after all. It costs nothing, and the next request to it goes without. */
export class FormRefused extends Error {}

/** Models that refused a schema, for as long as the app is open. */
const refusedForm = new Set<string>();

// a slow model may take as long as it likes, as long as it keeps going
const LONGEST_SILENCE = 90_000;
// OpenRouter says every few seconds that a model is still at it, also when it thinks without showing it
const LONGEST_WITHOUT_WORDS = 10 * 60_000;

export function openRouterAsk(deps: { allowTraining: () => boolean }): Ask {
  return async ({ model, system, prompt, maxTokens, signal, schema, effort }) => {
    const inForm = !!schema && !!findModel(model)?.fixedForm && !refusedForm.has(model);
    let answered = false;
    const openrouter = openRouter(async (...args) => {
      const response = await askOpenRouter(...args);
      answered = response.ok;
      const passing = new TransformStream<Uint8Array, Uint8Array>({
        transform(piece, controller) {
          heard();
          controller.enqueue(piece);
        },
      });
      return new Response(response.body?.pipeThrough(passing), response);
    });
    const stop = new AbortController();
    const abortSignal = AbortSignal.any([signal, stop.signal]);
    let silence: ReturnType<typeof setTimeout> | undefined;
    let wordless: ReturnType<typeof setTimeout> | undefined;
    const giveUp = () => stop.abort(new DOMException("Nothing arrived for too long.", "TimeoutError"));
    const heard = () => {
      clearTimeout(silence);
      if (!stop.signal.aborted) silence = setTimeout(giveUp, LONGEST_SILENCE);
    };
    const read = () => {
      clearTimeout(wordless);
      wordless = setTimeout(giveUp, LONGEST_WITHOUT_WORDS);
    };
    const reply: AskReply = { text: "", input: 0, output: 0, cost: null, truncated: false };
    let thoughts = "";
    let finished = false;
    const arrived = () => ({ ...reply, output: reply.output || tokensOf(reply.text + thoughts) });
    try {
      heard();
      read();
      const { fullStream } = streamText({
        model: openrouter(model, {
          provider: { data_collection: deps.allowTraining() ? "allow" : "deny" },
          usage: { include: true },
          extraBody: {
            ...forOnce(model),
            ...(effort && { reasoning: { effort } }),
            // not through the SDK, which would hold back an answer in any other form
            ...(inForm ? { response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } } } : {}),
          },
        }),
        system,
        prompt,
        maxOutputTokens: maxTokens,
        maxRetries: 0, // a run decides itself when to wait and when to stop
        abortSignal,
        onError: () => {}, // errors come through the stream as well
      });
      for await (const part of fullStream) {
        if (part.type === "error") throw part.error;
        if (part.type === "text-delta" || part.type === "reasoning-delta") read();
        if (part.type === "text-delta") reply.text += part.text;
        if (part.type === "reasoning-delta") thoughts += part.text;
        if (part.type !== "finish-step") continue;
        const reported = (part.providerMetadata?.openrouter?.usage as { cost?: unknown } | undefined)?.cost;
        reply.input = part.usage.inputTokens ?? 0;
        reply.output = part.usage.outputTokens ?? 0;
        reply.cost = typeof reported === "number" ? reported : null;
        reply.truncated = part.finishReason === "length";
        // without a reason to stop, the connection only ended
        finished = !!part.rawFinishReason && part.rawFinishReason !== "error";
      }
      if (!finished) throw asError({ message: "The answer broke off." });
    } catch (err) {
      const cause = abortSignal.aborted ? abortSignal.reason : asError(err);
      if (inForm && !arrived().output && mayMeanForm(cause, model)) {
        refusedForm.add(model);
        throw new FormRefused();
      }
      // refused, or never got through, so there is nothing to pay for
      if (!answered && !abortSignal.aborted) throw cause;
      throw new Unfinished(arrived(), cause);
    } finally {
      stop.abort(); // nobody should go on writing an answer that isn't read any more
      clearTimeout(silence);
      clearTimeout(wordless);
    }
    return arrived();
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** What goes wrong in the middle of an answer arrives as plain data, often without a status. */
function asError(err: unknown): Error {
  if (err instanceof Error) return err;
  const { message, code } = (err ?? {}) as { message?: string; code?: unknown };
  return Object.assign(new Error(message), { statusCode: typeof code === "number" ? code : 502 });
}

const statusOf = (err: any): number | undefined => err?.statusCode ?? err?.status ?? err?.data?.error?.code;
const wordsOf = (err: any) => `${err?.message ?? err} ${err?.responseBody ?? ""}`.toLowerCase();
const TOO_LONG = /context.length|too many tokens|too long/;

/** Providers word this in many ways, so it is any refusal that isn't clearly about something else. */
const mayMeanForm = (err: unknown, model: string) =>
  [400, 404, 422].includes(statusOf(err) ?? 0) &&
  !serverProblem(err) &&
  !isPrivacyRefusal(err) &&
  settingsFor(err, model) !== "key" && // the key or the credit
  !TOO_LONG.test(wordsOf(err));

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

export function problemWith(err: unknown, model: string): Problem {
  const e = err as any;
  const status = statusOf(err);
  const text = wordsOf(err);
  const name = labelFor(model);
  const problem = (kind: Problem["kind"], message: string, more: Partial<Problem> = {}): Problem => ({
    kind, message, model: false, ...more,
  });

  const own = serverProblem(err);
  if (own?.code === "offline" || own?.code === "too-often") return problem("busy", own.message, { wait: retryAfter(e?.responseHeaders) });
  if (own?.code === "failed" || own?.code === "database") return problem("flaky", own.message);
  if (own) return problem(own.code === "too-large" ? "note" : "halt", own.message);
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
  if (TOO_LONG.test(text))
    return problem("note", `This was too long for ${name}.`);
  return problem("note", `${name} couldn't answer${status ? ` (error ${status})` : ""}.`);
}

function retryAfter(headers: Record<string, string> | undefined): number | undefined {
  const seconds = Number(headers?.["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}
