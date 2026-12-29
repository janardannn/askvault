/**
 * Embeddings: turning text into numbers that sit close together when the
 * meaning does. Only this file and rerank.ts use the network, and they are only
 * called with a config the user agreed to.
 */

import { OPENROUTER, type Problem } from "../api";
import { problemIn } from "../problem";
import { askOpenRouter } from "../remote";
import { EngineError } from "./errors";
import { pool } from "./indexer";
import type { Vectors } from "./pack";
import type { EngineConfig } from "./protocol";
import type { Db } from "./schema";
import { missingHashes, textFor } from "./vectors";

export type EmbedConfig = NonNullable<EngineConfig["embedding"]>;

const URL = `${OPENROUTER}/embeddings`;
const BATCH = 64;
const PARALLEL = 3;
const TRIES = 5;
const TIMEOUT = 60_000;

/** The model can't take this input. Other inputs may be fine. */
class RefusedInput extends EngineError {}

export interface EmbedOptions {
  signal?: AbortSignal;
  tries?: number;
  timeout?: number;
  wait?: (ms: number) => Promise<void>;
}
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const aborted = (signal?: AbortSignal) =>
  new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));

/**
 * One vector per text, in the same order. Retries when the service is busy or
 * briefly down, and asks for the texts again each time, since some may be gone by then.
 */
export async function embedBatch(cfg: EmbedConfig, texts: () => string[], opts: EmbedOptions = {}): Promise<number[][]> {
  const { tries = TRIES, wait = pause, timeout = TIMEOUT } = opts;
  // sent as it is, an empty list could be read as "any company"
  if (!cfg.providers.length)
    throw new EngineError(`Nothing was sent, because you haven't agreed to a company for search by meaning. Choose one in Settings. ${WORKS}`, "provider");
  for (let attempt = 1; ; attempt++) {
    opts.signal?.throwIfAborted();
    const input = texts();
    if (!input.length) return [];
    let failure: EngineError;
    try {
      const res = await askOpenRouter(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: cfg.model,
          input,
          encoding_format: "float",
          provider: { only: cfg.providers, data_collection: cfg.allowTraining ? "allow" : "deny" },
        }),
        signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(opts.signal ? [opts.signal] : [])]),
      });
      const body = await res.json().catch(() => null);
      const vectors = readVectors(body, input.length);
      if (res.ok && vectors) return vectors;
      const status = res.ok ? Number(body?.error?.code) || 502 : res.status;
      const message = String(body?.error?.message ?? "");
      const own = problemIn(body);
      if (status < 500 && status !== 429 && status !== 408) throw own ? stopped(own) : refusal(cfg, status, message);
      if (own) failure = stopped(own);
      else failure = status < 500 ? paused("OpenRouter is busy", "network") : paused(unavailable(cfg), "provider");
    } catch (err) {
      opts.signal?.throwIfAborted();
      if (err instanceof EngineError) throw err;
      failure = paused("Couldn't reach OpenRouter", "network");
    }
    if (attempt >= tries) throw failure;
    opts.signal?.throwIfAborted();
    await Promise.race([wait(1000 * 2 ** (attempt - 1)), aborted(opts.signal)]);
  }
}

function readVectors(body: unknown, expected: number): number[][] | null {
  const data = (body as { data?: { index?: number; embedding?: number[] }[] } | null)?.data;
  if (!Array.isArray(data) || data.length !== expected) return null;
  const out: number[][] = [];
  data.forEach((d, i) => {
    if (Array.isArray(d.embedding) && d.embedding.length) out[d.index ?? i] = d.embedding;
  });
  return out.length === expected && !out.includes(undefined as never) ? out : null;
}

const WORKS = "Search by words still works.";
const unavailable = ({ model, providers }: EmbedConfig) => `${model} isn't available from ${providers.join(" or ")} right now`;

const paused = (why: string, problem: "network" | "provider") =>
  new EngineError(`${why}, so search by meaning is paused. It carries on at the next update. ${WORKS}`, problem);

/** The askvault server itself said no, for example because the person is signed out. */
const stopped = ({ code, message }: Problem) =>
  new EngineError(`${message} Search by meaning is paused, and carries on at the next update. ${WORKS}`, code === "no-key" ? "key" : "other");

function refusal(cfg: EmbedConfig, status: number, message: string): EngineError {
  const { model } = cfg;
  if (/data policy|data_collection|privacy/i.test(message))
    return new EngineError(
      `For ${model}, ${cfg.providers.join(" or ")} doesn't promise not to train on your notes, so they weren't sent. Choose another model for search by meaning, or allow training in Settings. ${WORKS}`,
      "provider",
    );
  if (status === 401)
    return new EngineError(
      `OpenRouter rejected your key, so search by meaning stopped and questions can't be answered. Replace the key in Settings. ${WORKS}`,
      "key",
    );
  if (status === 402)
    return new EngineError(
      `Your OpenRouter credit has run out, so search by meaning stopped. Answers from paid models need credit too. Add some at openrouter.ai/credits. ${WORKS}`,
      "credit",
    );
  if (status === 403 && /limit/i.test(message))
    return new EngineError(
      `Your OpenRouter key has reached its spending limit, so search by meaning stopped. Answers from paid models need it too. Raise the limit at openrouter.ai/settings/keys. ${WORKS}`,
      "credit",
    );
  if (status === 404)
    return new EngineError(
      `${unavailable(cfg)}, so search by meaning stopped. Your notes weren't sent to any other company. Choose another model in Settings. ${WORKS}`,
      "provider",
    );
  const detail = `${model} refused the request, so search by meaning stopped${message ? `: ${message}` : ""}. Choose another model for search by meaning in Settings. ${WORKS}`;
  return new (status === 403 ? EngineError : RefusedInput)(detail, "provider");
}

export interface MissingOptions extends EmbedOptions {
  /** Gets each batch as it arrives, so stopping at any point loses nothing and the next run continues. */
  onMade: (made: Vectors) => void;
  /** Asked before every request. Throws when nothing more may be made for now. */
  check?: () => void;
}

/** Embed every section that has no vector yet, each text at most once. */
export async function embedMissing(db: Db, cfg: EmbedConfig, opts: MissingOptions): Promise<void> {
  const finished = new Set<string>(); // made, or refused
  let proven = false; // whether this model has accepted anything yet

  const embed = async (hashes: string[]): Promise<void> => {
    opts.check?.();
    let sent: string[] = [];
    // read before every try: the note may have changed or been left out meanwhile
    const texts = () => {
      const items = hashes.flatMap((hash) => {
        const text = textFor(db, hash);
        return text ? [{ hash, text }] : [];
      });
      sent = items.map((i) => i.hash);
      return items.map((i) => i.text);
    };
    let vectors: number[][];
    try {
      vectors = await embedBatch(cfg, texts, opts);
    } catch (err) {
      if (!(err instanceof RefusedInput)) throw err;
      // is it the model, or something in this batch?
      if (!proven) await embedBatch(cfg, () => ["hello"], opts);
      proven = true;
      if (hashes.length === 1) return void finished.add(hashes[0]);
      const half = Math.ceil(hashes.length / 2);
      await embed(hashes.slice(0, half));
      return embed(hashes.slice(half));
    }
    if (!vectors.length) return;
    opts.signal?.throwIfAborted();
    proven = true;
    for (const hash of sent) finished.add(hash);
    opts.onMade(sent.map((hash, i) => [hash, quantise(vectors[i])]));
  };

  for (;;) {
    const todo = missingHashes(db, cfg.model).filter((h) => !finished.has(h));
    if (!todo.length) return;
    const batches: string[][] = [];
    for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    // the first goes alone, so a rejected key costs one request
    if (!proven) await embed(batches.shift()!);
    await pool(batches, PARALLEL, embed);
  }
}

/** One byte per number is plenty for ranking, and a quarter of the size. */
export function quantise(vector: number[]): Int8Array {
  let max = 0;
  for (const x of vector) max = Math.max(max, Math.abs(x));
  return Int8Array.from(vector, (x) => Math.round((x / (max || 1)) * 127));
}
