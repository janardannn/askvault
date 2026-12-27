/**
 * Embeddings: turning text into numbers that sit close together when the
 * meaning does. This is the only file in the engine that uses the network, and
 * it is only called with a config the user agreed to.
 */

import { EngineError } from "./errors";
import { pool } from "./indexer";
import type { EngineConfig } from "./protocol";
import type { Db } from "./schema";
import { missingHashes, saveVectors, textFor } from "./vectors";

export type EmbedConfig = NonNullable<EngineConfig["embedding"]>;

const URL = "https://openrouter.ai/api/v1/embeddings";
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

/** One vector per text, in the same order. Retries when the service is busy or briefly down. */
export async function embedBatch(cfg: EmbedConfig, texts: string[], opts: EmbedOptions = {}): Promise<number[][]> {
  const { tries = TRIES, wait = pause, timeout = TIMEOUT } = opts;
  for (let attempt = 1; ; attempt++) {
    opts.signal?.throwIfAborted();
    let problem: string;
    try {
      const res = await fetch(URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: cfg.model,
          input: texts,
          encoding_format: "float",
          provider: { data_collection: cfg.allowTraining ? "allow" : "deny" },
        }),
        signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(opts.signal ? [opts.signal] : [])]),
      });
      const body = await res.json().catch(() => null);
      const vectors = readVectors(body, texts.length);
      if (res.ok && vectors) return vectors;
      const status = res.ok ? Number(body?.error?.code) || 502 : res.status;
      const message = String(body?.error?.message ?? "");
      if (status < 500 && status !== 429 && status !== 408) throw refusal(cfg.model, status, message);
      problem = status === 429 ? "OpenRouter is busy" : "The embedding service is having problems";
    } catch (err) {
      opts.signal?.throwIfAborted();
      if (err instanceof EngineError) throw err;
      problem = "Couldn't reach OpenRouter";
    }
    if (attempt >= tries)
      throw new EngineError(`${problem}, so search by meaning is paused. It carries on at the next update. Keyword search still works.`);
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

function refusal(model: string, status: number, message: string): EngineError {
  const works = "Keyword search still works.";
  if (/data policy|data_collection|privacy/i.test(message))
    return new EngineError(
      `${model} has no provider that promises not to train on your notes, so they weren't sent. Choose another embedding model, or allow training in Settings. ${works}`,
    );
  if (status === 401) return new EngineError(`OpenRouter rejected your key, so search by meaning stopped. Replace the key in Settings. ${works}`);
  if (status === 402)
    return new EngineError(`Your OpenRouter credit has run out, so search by meaning stopped. Add credit at openrouter.ai/credits. ${works}`);
  if (status === 404) return new EngineError(`${model} isn't available for search by meaning. Choose another embedding model in Settings. ${works}`);
  const detail = `${model} refused the request, so search by meaning stopped${message ? `: ${message}` : ""}. Choose another embedding model in Settings. ${works}`;
  return status === 403 ? new EngineError(detail) : new RefusedInput(detail);
}

/**
 * Embed every section that has no vector yet. Each batch is saved as it
 * arrives, so stopping at any point loses nothing and the next run continues.
 */
export async function embedMissing(
  db: Db,
  cfg: EmbedConfig,
  opts: EmbedOptions & { onSaved: (saved: [string, Int8Array][]) => void },
): Promise<void> {
  const refused = new Set<string>();
  let proven = false; // whether this model has accepted anything yet

  const embed = async (hashes: string[]): Promise<void> => {
    // read the text only now: the note may have changed or been left out meanwhile
    const items = hashes.flatMap((hash) => {
      const text = textFor(db, hash);
      return text ? [{ hash, text }] : [];
    });
    if (!items.length) return;
    let vectors: number[][];
    try {
      vectors = await embedBatch(cfg, items.map((i) => i.text), opts);
    } catch (err) {
      if (!(err instanceof RefusedInput)) throw err;
      // is it the model, or something in this batch?
      if (!proven) await embedBatch(cfg, ["hello"], opts);
      proven = true;
      if (hashes.length === 1) return void refused.add(hashes[0]);
      const half = Math.ceil(hashes.length / 2);
      await embed(hashes.slice(0, half));
      return embed(hashes.slice(half));
    }
    opts.signal?.throwIfAborted();
    proven = true;
    const saved = items.map((item, i): [string, Int8Array] => [item.hash, quantise(vectors[i])]);
    saveVectors(db, cfg.model, saved);
    opts.onSaved(saved);
  };

  for (;;) {
    const todo = missingHashes(db, cfg.model).filter((h) => !refused.has(h));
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
