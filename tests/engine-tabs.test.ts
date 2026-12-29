/** The page and the worker, and two tabs with the same vault. */

import { beforeEach, expect, test, vi } from "vitest";
import { connect, type EnginePort } from "@/lib/engine/client";
import { EngineCore } from "@/lib/engine/core";
import type { EngineConfig, IndexStatus } from "@/lib/engine/protocol";
import { serve } from "@/lib/engine/serve";
import { remoteShelf } from "@/lib/engine/shelf";
import { browserTabs } from "@/lib/engine/tabs";
import { fromInput } from "@/lib/folder";
import { fileList } from "./chosen-folder";
import { fakeLocks, memoryDb, OFF, ON, ranking, RERANK, sentTexts, stubEmbeddings, stubRerank } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";
import { stubVectors } from "./fake-vectors";

/* eslint-disable @typescript-eslint/no-explicit-any */

beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("nothing may use the network here");
  });
});

// ---- the page and the worker -------------------------------------------------------

/** They talk through copies, as they would in a browser. */
function wire(engine: any, listen: (cb: (s: IndexStatus) => void) => void = () => {}) {
  const port: EnginePort = { postMessage: () => {}, onmessage: null, onerror: null, terminate: vi.fn() };
  const receive = serve(engine, (m) => queueMicrotask(() => port.onmessage?.({ data: structuredClone(m) } as MessageEvent)));
  listen((s) => port.onmessage?.({ data: structuredClone({ status: s }) } as MessageEvent));
  // real files are copied by a browser, and Node can't
  port.postMessage = (m) => void receive((m as any).method === "setFolder" ? (m as any) : structuredClone(m));
  return port;
}

function pageWith(files: Record<string, string>) {
  const vault = new FakeFolder(files);
  let emit: (s: IndexStatus) => void = () => {};
  const core = new EngineCore({ db: memoryDb(), root: vault.handle, onStatus: (s) => emit(s) });
  return { vault, core, engine: connect(wire(core, (cb) => (emit = cb))) };
}

test("the page gets results, status updates and readable errors from the worker", async () => {
  const { engine } = pageWith({ "a.md": "alpha", "b.md": "beta" });
  const states: string[] = [];
  const off = engine.onStatus((s) => states.push(s.state));
  await engine.configure(OFF);
  expect(await engine.sync()).toMatchObject({ state: "idle", notes: 2 });
  expect(states).toContain("indexing");
  off();
  const [hits, exact] = await Promise.all([engine.search("alpha", { limit: 5 }), engine.findExact("beta")]);
  expect(hits[0].path).toBe("a.md");
  expect(exact.matches).toBe(1);
  await expect(engine.readNote("../x.md")).rejects.toThrow(/inside your vault/);
  await expect(engine.listNotes({ after: "soon" })).rejects.toThrow(/YYYY-MM-DD/);
  // a fault in the engine is explained, with the detail kept
  const broken = connect(wire({ search: async () => { throw new TypeError("x is undefined"); } }));
  await expect(broken.search("a")).rejects.toThrow(/search index had a problem.*x is undefined/);
});

test("the order of a second model reaches the engine through the worker", async () => {
  const { engine } = pageWith({ "One.md": "launch launch launch plan", "Two.md": "The launch has a second plan for the spring." });
  const calls = stubRerank((body) => ranking(...body.documents.map((_: string, i: number) => i).reverse()));
  await engine.configure({ ...OFF, rerank: RERANK });
  await engine.sync();
  const usual = (await engine.search("launch")).map((h) => h.path);
  expect(calls).toEqual([]);
  expect((await engine.search("launch", { rerank: true })).map((h) => h.path)).toEqual([...usual].reverse());
});

test("a folder that is chosen again takes the place of the old one", async () => {
  const { engine } = pageWith({ "a.md": "alpha", "b.md": "beta" });
  await engine.configure(OFF);
  await engine.sync();
  const { list } = fileList({ "a.md": "alpha", "c.md": "gamma" });
  expect(await engine.setFolder(fromInput(list))).toMatchObject({ state: "idle", notes: 2 });
  expect((await engine.listNotes({ sort: "path" })).notes.map((n) => n.path)).toEqual(["a.md", "c.md"]);
  expect((await engine.readNote("c.md")).content).toBe("gamma");
});

test("closing answers whatever is still waiting, and a crashed worker does too", async () => {
  const silent = (): EnginePort => ({ postMessage: () => {}, onmessage: null, onerror: null, terminate: vi.fn() });
  const a = silent();
  const engine = connect(a);
  const waiting = engine.search("x");
  const closing = engine.close();
  await expect(waiting).rejects.toThrow(/closed/);
  a.onmessage?.({ data: { id: 2 } } as MessageEvent);
  await closing;
  expect(a.terminate).toHaveBeenCalled();
  await expect(engine.search("x")).rejects.toThrow(/closed/);

  const b = silent();
  const crashed = connect(b);
  const seen: IndexStatus[] = [];
  crashed.onStatus((s) => seen.push(s));
  const last = { state: "indexing", notes: 7, sections: 9, embedded: 0, failed: [], updatedAt: 5, done: 1, total: 2 } as const;
  b.onmessage?.({ data: { status: { ...last, failed: [] } } } as unknown as MessageEvent);
  const lost = crashed.search("x");
  b.onerror?.({ message: "out of memory" } as ErrorEvent);
  await expect(lost).rejects.toThrow(/stopped working.*Reload/);
  // nothing else would tell the page that indexing has ended
  expect(seen.at(-1)).toMatchObject({ state: "error", problem: "other", notes: 7, message: expect.stringMatching(/stopped working.*Reload/) });
});

// ---- two tabs ------------------------------------------------------------------------

const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i}.md`, `Note ${i} about the car`]));

function browser(files: Record<string, string>) {
  const locks = fakeLocks();
  const vault = new FakeFolder(files);
  const server = stubVectors();
  const open = async (config: EngineConfig = ON) => {
    const seen: IndexStatus[] = [];
    const tabs = browserTabs("v1", locks);
    const engine = new EngineCore({ db: memoryDb(), root: vault.handle, shelf: remoteShelf("", "v1"), tabs, onStatus: (s) => seen.push(s), wait: async () => {} });
    await engine.configure(config);
    return { engine, seen };
  };
  return { vault, server, locks, open };
}

test("two tabs work at the same time, and together pay for each section once", async () => {
  const calls = stubEmbeddings();
  const { open, server } = browser({ ...many(400), "Food.md": "# Dinner\nAn onion soup." });
  const [one, two] = [await open(), await open()];
  await Promise.all([one.engine.sync(), two.engine.sync()]);
  expect((await two.engine.search("car", { mode: "keyword" })).length).toBeGreaterThan(0);
  await Promise.all([one.engine.settled(), two.engine.settled()]);
  expect(sentTexts(calls)).toHaveLength(401);
  for (const { engine } of [one, two]) {
    expect(await engine.status()).toMatchObject({ state: "idle", embedded: 401 });
    expect((await engine.search("recipe"))[0]).toMatchObject({ path: "Food.md", via: ["meaning"] });
  }
  expect(server.count("PUT")).toBeLessThan(4);
  await Promise.all([one.engine.close(), two.engine.close()]);
});

test("when one tab closes in the middle, the other carries on where it stopped", async () => {
  const calls = stubEmbeddings();
  const reply = globalThis.fetch;
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  // the first request is answered, and the next ones only once the first tab is gone
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (calls.length && (await gate), reply(url, init)));
  const { open, locks } = browser(many(400));
  const one = await open();
  await one.engine.sync();
  await vi.waitFor(async () => expect((await one.engine.status()).embedded).toBe(64));
  const two = await open();
  await two.engine.sync();
  expect(await two.engine.status()).toMatchObject({ state: "embedding" });
  await one.engine.close();
  release();
  await two.engine.settled();
  expect(await two.engine.status()).toMatchObject({ state: "idle", embedded: 400 });
  expect(sentTexts(calls)).toHaveLength(400);
  await two.engine.close();
  await vi.waitFor(() => expect(locks.held.size).toBe(0));
});

test("a tab that only waits stops when search by meaning is turned off", async () => {
  const calls = stubEmbeddings();
  const { open, locks } = browser(many(10));
  let release = () => {};
  void locks.request("askvault-embeddings-v1-fake/embed", {}, () => new Promise<void>((r) => (release = r)));
  const { engine } = await open();
  await engine.sync();
  await new Promise((r) => setTimeout(r, 20));
  expect(calls).toEqual([]);
  expect((await engine.status()).state).toBe("embedding");
  await engine.configure(OFF);
  expect(await engine.status()).toMatchObject({ state: "idle", embedded: 0 });
  release();
  await engine.close();
});
