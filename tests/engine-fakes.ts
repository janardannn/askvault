/** An engine running in this process on an in-memory database, and a fake embeddings API. */
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { vi } from "vitest";
import { EngineCore } from "@/lib/engine/core";
import type { EngineConfig, IndexStatus } from "@/lib/engine/protocol";
import { FakeFolder } from "./fake-vault";

/* eslint-disable @typescript-eslint/no-explicit-any */
const sqlite3 = await sqlite3InitModule();
export const memoryDb = () => new sqlite3.oo1.DB(":memory:");

export const ON: EngineConfig = { excluded: [], embedding: { apiKey: "test", model: "fake/embed", allowTraining: false } };
export const OFF: EngineConfig = { excluded: [], embedding: null };

export async function engineFor(files: Record<string, string> | FakeFolder, config = OFF, db = memoryDb()) {
  const vault = files instanceof FakeFolder ? files : new FakeFolder(files);
  const seen: IndexStatus[] = [];
  const engine = new EngineCore({ db, root: vault.handle, onStatus: (s) => seen.push(s), wait: async () => {} });
  await engine.configure(config);
  await engine.sync();
  await engine.settled();
  return { engine, vault, db, seen };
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
