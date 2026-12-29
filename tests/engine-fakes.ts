/** An engine running in this process, a fake embeddings API, and the tabs of one browser. */
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { vi } from "vitest";
import { EngineCore } from "@/lib/engine/core";
import type { EngineConfig, IndexStatus } from "@/lib/engine/protocol";
import type { Db } from "@/lib/engine/schema";
import type { Shelf } from "@/lib/engine/shelf";
import { FakeFolder } from "./fake-vault";
import { memoryShelf } from "./fake-vectors";
import { bodyOf } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
const sqlite3 = await sqlite3InitModule();
export const memoryDb = () => new sqlite3.oo1.DB(":memory:");

export const ON: EngineConfig = { excluded: [], embedding: { model: "fake/embed", providers: ["fake"], allowTraining: false } };
export const OFF: EngineConfig = { excluded: [], embedding: null };

/** One shelf for each database, so an engine that is started again on it finds what was saved. */
const shelves = new WeakMap<Db, Shelf>();
const shelfOf = (db: Db) => shelves.get(db) ?? shelves.set(db, memoryShelf().shelf).get(db)!;

export async function engineOn(root: FileSystemDirectoryHandle, config = OFF, db = memoryDb()) {
  const seen: IndexStatus[] = [];
  const engine = new EngineCore({ db, root, shelf: shelfOf(db), onStatus: (s) => seen.push(s), wait: async () => {} });
  await engine.configure(config);
  await engine.sync();
  await engine.settled();
  return { engine, db, seen };
}

export async function engineFor(files: Record<string, string> | FakeFolder, config = OFF, db = memoryDb()) {
  const vault = files instanceof FakeFolder ? files : new FakeFolder(files);
  return { ...(await engineOn(vault.handle, config, db)), vault };
}

// Words with the same meaning share a dimension, so rewording can be tested.
const CONCEPTS = [
  ["car", "vehicle", "automobile", "garage"], ["doctor", "physician", "clinic"], ["sleep", "insomnia", "awake"],
  ["money", "salary", "budget", "cash"], ["cook", "recipe", "soup", "kitchen"], ["trip", "travel", "flight", "holiday"],
];
export function fakeVector(text: string): number[] {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const v = [0.05, ...CONCEPTS.map((c) => words.filter((w) => c.includes(w)).length)];
  return [...v, words.length % 7 ? 0.01 : 0.02];
}

/** Answers embedding calls, and records every request so tests can see what left the device. */
export function stubEmbeddings(answer?: (body: any, n: number) => Response | null) {
  const calls: any[] = [];
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (init.signal?.aborted) throw init.signal.reason;
    const body = await bodyOf(init);
    calls.push({ url: String(url), headers: init.headers, body });
    const custom = answer?.(body, calls.length);
    if (custom) return custom;
    return Response.json({ data: body.input.map((t: string, index: number) => ({ index, embedding: fakeVector(t) })) });
  });
  return calls;
}
export const sentTexts = (calls: any[]): string[] => calls.flatMap((c) => c.body.input);

export const RERANK: NonNullable<EngineConfig["rerank"]> = { model: "fake/rerank", providers: ["judge"], allowTraining: false };

/** What a rerank model sends back: places in the list it got, best first. */
export const ranking = (...order: number[]) =>
  Response.json({ results: order.map((index, i) => ({ index, relevance_score: 1 / (i + 1), document: { text: "" } })) });

/** Answers rerank calls and records them; everything else goes on to the `fetch` that was there. Turns the order around unless told otherwise. */
export function stubRerank(answer?: (body: any, n: number, signal: AbortSignal) => Response | Promise<Response>) {
  const calls: any[] = [];
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url).endsWith("/rerank")) return rest(url, init);
    if (init.signal?.aborted) throw init.signal.reason;
    const body = await bodyOf(init);
    calls.push({ url: String(url), method: init.method, headers: init.headers, body });
    if (answer) return answer(body, calls.length, init.signal);
    return ranking(...body.documents.map((_: string, i: number) => i).reverse());
  });
  return calls;
}

// ---- tabs of one browser ----------------------------------------------------

/** The parts of the browser's lock manager the engine uses. */
export function fakeLocks() {
  const held = new Map<string, object>();
  const waiting = new Map<string, (() => void)[]>();
  const request = async (name: string, opts: LockOptions, cb: (lock: unknown) => unknown): Promise<unknown> => {
    opts.signal?.throwIfAborted();
    if (held.has(name)) {
      if (opts.ifAvailable) return cb(null);
      await new Promise<void>((resolve, reject) => {
        waiting.set(name, [...(waiting.get(name) ?? []), resolve]);
        opts.signal?.addEventListener("abort", () => {
          waiting.set(name, waiting.get(name)!.filter((next) => next !== resolve));
          reject(opts.signal!.reason);
        });
      });
    }
    held.set(name, {});
    try {
      return await cb({ name });
    } finally {
      held.delete(name);
      waiting.get(name)?.shift()?.();
    }
  };
  return { request, held } as unknown as LockManager & { held: Map<string, unknown> };
}
