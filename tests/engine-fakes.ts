/** An engine running in this process on an in-memory database, and a fake embeddings API. */
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { vi } from "vitest";
import { EngineCore } from "@/lib/engine/core";
import type { Store } from "@/lib/engine/host";
import type { EngineConfig, IndexStatus } from "@/lib/engine/protocol";
import { FakeFolder } from "./fake-vault";

/* eslint-disable @typescript-eslint/no-explicit-any */
const sqlite3 = await sqlite3InitModule();
export const memoryDb = () => new sqlite3.oo1.DB(":memory:");

export const ON: EngineConfig = { excluded: [], embedding: { apiKey: "test", model: "fake/embed", providers: ["fake"], allowTraining: false } };
export const OFF: EngineConfig = { excluded: [], embedding: null };

export async function engineOn(root: FileSystemDirectoryHandle, config = OFF, db = memoryDb()) {
  const seen: IndexStatus[] = [];
  const engine = new EngineCore({ db, root, onStatus: (s) => seen.push(s), wait: async () => {} });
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
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, body });
    const custom = answer?.(body, calls.length);
    if (custom) return custom;
    return Response.json({ data: body.input.map((t: string, index: number) => ({ index, embedding: fakeVector(t) })) });
  });
  return calls;
}
export const sentTexts = (calls: any[]): string[] => calls.flatMap((c) => c.body.input);

export const RERANK: NonNullable<EngineConfig["rerank"]> = { apiKey: "test", model: "fake/rerank", providers: ["judge"], allowTraining: false };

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
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), method: init.method, headers: init.headers, body });
    if (answer) return answer(body, calls.length, init.signal);
    return ranking(...body.documents.map((_: string, i: number) => i).reverse());
  });
  return calls;
}

// ---- tabs of one browser ----------------------------------------------------

/** The parts of Chrome's lock manager the engine uses. */
export function fakeLocks() {
  const held = new Map<string, { steal: (e: Error) => void }>();
  const waiting = new Map<string, (() => void)[]>();
  const request = async (name: string, opts: LockOptions, cb: (lock: unknown) => unknown): Promise<unknown> => {
    if (held.has(name) && opts.steal) {
      held.get(name)!.steal(Object.assign(new Error("Lock stolen"), { name: "AbortError" }));
      held.delete(name);
    } else if (held.has(name)) {
      if (opts.ifAvailable) return cb(null);
      await new Promise<void>((resolve, reject) => {
        waiting.set(name, [...(waiting.get(name) ?? []), resolve]);
        opts.signal?.addEventListener("abort", () => reject(opts.signal!.reason));
      });
    }
    let steal!: (e: Error) => void;
    const stolen = new Promise<never>((_, reject) => (steal = reject));
    const mine = { steal };
    held.set(name, mine);
    try {
      return await Promise.race([Promise.resolve(cb({ name })), stolen]);
    } finally {
      if (held.get(name) === mine) held.delete(name);
      waiting.get(name)?.shift()?.();
    }
  };
  return { request, held } as unknown as LockManager & { held: Map<string, unknown> };
}

/** One index file that, like the real one, only one tab may have open. */
export function sharedFile() {
  const file = { db: memoryDb(), openBy: null as object | null, erased: 0 };
  const store = (): Store => {
    const me = {};
    return {
      async open() {
        if (file.openBy && file.openBy !== me) throw new Error("the file is still open in another tab");
        file.openBy = me;
        return file.db;
      },
      close() {
        if (file.openBy === me) file.openBy = null;
      },
      async erase() {
        file.erased++;
        file.db = memoryDb();
      },
    };
  };
  return { file, store };
}
