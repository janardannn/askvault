import { beforeEach, expect, test, vi } from "vitest";
import { connect, type EnginePort } from "@/lib/engine/client";
import { EngineHost, type Store } from "@/lib/engine/host";
import type { IndexStatus } from "@/lib/engine/protocol";
import { serve } from "@/lib/engine/serve";
import { fakeLocks, OFF, ON, sharedFile, stubEmbeddings } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";

/* eslint-disable @typescript-eslint/no-explicit-any */

function world(files: Record<string, string> = { "a.md": "alpha" }) {
  const locks = fakeLocks();
  const { file, store } = sharedFile();
  const vault = new FakeFolder(files);
  const tab = async (vaultId = "v1") => {
    const seen: IndexStatus[] = [];
    const host = new EngineHost({ root: vault.handle, vaultId, locks, store: store(), onStatus: (s) => seen.push(s), grace: 20 });
    await host.start();
    await host.configure(OFF);
    return { host, seen };
  };
  return { locks, file, vault, tab };
}

beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("nothing may use the network here");
  });
});

test("a second tab is blocked, says so, and leaves the first alone", async () => {
  const { tab, file } = world();
  const one = await tab();
  await one.host.sync();
  const owner = file.openBy;
  const two = await tab();
  expect(await two.host.status()).toMatchObject({ state: "blocked", message: expect.stringMatching(/another tab/) });
  expect(await two.host.sync()).toMatchObject({ state: "blocked" });
  await expect(two.host.search("alpha")).rejects.toThrow(/another tab/);
  await expect(two.host.readNote("a.md")).rejects.toThrow(/another tab/);
  expect(file.openBy).toBe(owner);
  expect(await one.host.search("alpha")).toHaveLength(1);
});

test("taking over moves the engine, and the first tab lets go of its files", async () => {
  const { tab, vault } = world();
  const one = await tab();
  await one.host.sync();
  const two = await tab();
  vault.write("b.md", "beta");
  expect(await two.host.takeOver()).toMatchObject({ state: "idle", notes: 2 });
  expect(await two.host.search("beta")).toHaveLength(1);
  expect(one.seen.at(-1)).toMatchObject({ state: "blocked" });
  await expect(one.host.search("alpha")).rejects.toThrow(/another tab/);
  // and back again
  expect(await one.host.takeOver()).toMatchObject({ state: "idle", notes: 2 });
  expect(two.seen.at(-1)!.state).toBe("blocked");
});

test("taking over in the middle of a sync corrupts nothing", async () => {
  const { tab } = world(Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`${i}.md`, `note ${i} alpha`])));
  const one = await tab();
  const two = await tab();
  const underWay = new Promise<void>((resolve) => {
    one.seen.push = (s) => (s.done && resolve(), 0);
  });
  const cut = one.host.sync();
  await underWay;
  expect((await one.host.status()).notes).toBeLessThan(900);
  const [first, second] = await Promise.all([cut, two.host.takeOver()]);
  expect(first.state).toBe("blocked");
  expect(second).toMatchObject({ state: "idle", notes: 900, sections: 900 });
  expect((await two.host.findExact("alpha")).matches).toBe(900);
});

test("losing the index while still opening it lets go of the files", async () => {
  const { locks, vault, tab, file } = world();
  const slow = sharedFile();
  let opened!: () => void;
  const opening = new Promise<void>((r) => (opened = r));
  const inner = slow.store();
  const close = vi.fn(inner.close);
  const store: Store = { ...inner, close, open: async () => (await opening, inner.open()) };
  const one = new EngineHost({ root: vault.handle, vaultId: "v1", locks, store, onStatus() {}, grace: 20 });
  const starting = one.start();
  await vi.waitFor(() => expect(locks.held.size).toBe(1));
  const two = await tab();
  await two.host.takeOver();
  opened();
  await starting;
  expect(slow.file.openBy).toBeNull();
  expect((await one.status()).state).toBe("blocked");
  expect(file.openBy).not.toBeNull();
});

test("a lock manager that refuses is reported, not waited for", async () => {
  const locks = { request: async () => { throw Object.assign(new Error("denied"), { name: "SecurityError" }); } } as unknown as LockManager;
  const host = new EngineHost({ root: new FakeFolder().handle, vaultId: "v", locks, store: sharedFile().store(), onStatus() {}, grace: 5 });
  await host.start();
  expect(await host.status()).toMatchObject({ state: "error", message: expect.stringContaining("denied") });
});

test("a blocked tab carries on by itself once the other one closes", async () => {
  const { tab, locks } = world();
  const one = await tab();
  const two = await tab();
  await two.host.configure(OFF);
  one.host.close();
  await vi.waitFor(() => expect(locks.held.size).toBe(0));
  expect(await two.host.sync()).toMatchObject({ state: "idle", notes: 1 });
});

test("reopening the page isn't mistaken for a second tab", async () => {
  const { tab } = world();
  const one = await tab();
  setTimeout(() => one.host.close(), 5);
  expect((await (await tab()).host.status()).state).toBe("idle");
});

test("different vaults don't block each other", async () => {
  const locks = fakeLocks();
  for (const vaultId of ["v1", "v2"]) {
    const host = new EngineHost({ root: new FakeFolder({ "a.md": "x" }).handle, vaultId, locks, store: sharedFile().store(), onStatus() {}, grace: 5 });
    await host.start();
    expect(await host.sync()).toMatchObject({ state: "idle", notes: 1 });
  }
});

test("a damaged index file is replaced and filled again", async () => {
  const { tab, file } = world();
  file.db.selectValue = () => {
    throw Object.assign(new Error("database disk image is malformed"), { name: "SQLite3Error", resultCode: 11 });
  };
  const { host } = await tab();
  expect(file.erased).toBe(1);
  expect(await host.sync()).toMatchObject({ state: "idle", notes: 1 });
});

test("rebuild replaces an index that broke while in use", async () => {
  const { tab, file, vault } = world();
  const { host } = await tab();
  await host.sync();
  file.db.transaction = () => {
    throw Object.assign(new Error("malformed"), { name: "SQLite3Error", resultCode: 267 });
  };
  vault.write("b.md", "beta");
  expect(await host.sync()).toMatchObject({ state: "error", message: expect.stringMatching(/Rebuild it in Settings/) });
  expect(await host.rebuild()).toMatchObject({ state: "idle", notes: 2 });
  expect(file.erased).toBe(1);
});

test("other trouble opening the index is reported, and never erases it", async () => {
  const { file, vault, locks } = world();
  let broken = true;
  const store: Store = {
    open: async () => {
      if (broken) throw new Error("disk full");
      return file.db;
    },
    close() {},
    erase: async () => void file.erased++,
  };
  const host = new EngineHost({ root: vault.handle, vaultId: "v", locks, store, onStatus() {}, grace: 5 });
  await host.start();
  expect(await host.status()).toMatchObject({ state: "error", message: expect.stringContaining("disk full") });
  await expect(host.search("alpha")).rejects.toThrow(/disk full/);
  broken = false;
  expect(await host.sync()).toMatchObject({ state: "idle", notes: 1 });
  expect(file.erased).toBe(0);
});

const malformed = () => Object.assign(new Error("malformed"), { name: "SQLite3Error", resultCode: 267 });

test("a rebuild that can't replace the broken file says so, isn't blamed on another tab, and can be tried again", async () => {
  const { file, store } = sharedFile();
  const { vault, locks } = world();
  let stuck = true;
  const mine = store();
  const erase = async () => {
    if (stuck) throw new Error("disk is busy");
    await mine.erase();
  };
  const host = new EngineHost({ root: vault.handle, vaultId: "v", locks, store: { ...mine, erase }, onStatus() {}, grace: 5 });
  await host.start();
  file.db.transaction = () => {
    throw malformed();
  };
  expect(await host.sync()).toMatchObject({ state: "error", problem: "other" });
  expect(await host.rebuild()).toMatchObject({ state: "error", problem: "other", message: expect.stringMatching(/malformed|disk is busy/) });
  expect((await host.sync()).state).toBe("error");
  stuck = false;
  expect(await host.rebuild()).toMatchObject({ state: "idle", notes: 1 });
  expect(file.erased).toBe(1);
});

test("a question asked while the index is being replaced waits for it", async () => {
  const { file, store } = sharedFile();
  const { vault, locks } = world();
  const mine = store();
  let finish = () => {};
  const erase = async () => {
    await new Promise<void>((r) => (finish = r));
    await mine.erase();
  };
  const host = new EngineHost({ root: vault.handle, vaultId: "v", locks, store: { ...mine, erase }, onStatus() {}, grace: 5 });
  await host.start();
  file.db.transaction = () => {
    throw malformed();
  };
  const rebuilt = host.rebuild();
  await vi.waitFor(() => expect(file.openBy).toBeNull());
  const answers = Promise.all([host.listNotes(), host.status()]);
  await new Promise((r) => setTimeout(r, 5));
  finish();
  expect((await answers)[1].state).not.toBe("blocked");
  expect(await rebuilt).toMatchObject({ state: "idle", notes: 1 });
});

test("a folder left out while the index is still opening is left out", async () => {
  const { file, store } = sharedFile();
  const { locks } = world();
  const vault = new FakeFolder({ "a.md": "alpha", "Private/b.md": "alpha" });
  let opened = () => {};
  const slow: Store = { ...store(), open: () => new Promise((r) => (opened = () => r(file.db))) };
  const host = new EngineHost({ root: vault.handle, vaultId: "v", locks, store: slow, onStatus() {}, grace: 5 });
  const started = host.start();
  await vi.waitFor(() => expect(locks.held.size).toBe(1));
  const configured = host.configure({ ...OFF, excluded: ["Private"] });
  opened();
  await Promise.all([started, configured]);
  expect(await host.sync()).toMatchObject({ state: "idle", notes: 1 });
});

test("closing while waiting for the index doesn't leave it locked", async () => {
  const { locks, tab } = world();
  const one = await tab();
  const waiting = new EngineHost({ root: new FakeFolder().handle, vaultId: "v1", locks, store: sharedFile().store(), onStatus() {}, grace: 500 });
  const starting = waiting.start();
  await new Promise((r) => setTimeout(r, 5));
  waiting.close();
  one.host.close();
  await starting;
  await vi.waitFor(() => expect(locks.held.size).toBe(0));
});

test("a file that won't close still frees the index for other tabs", async () => {
  const { locks, vault, tab } = world();
  const close = () => {
    throw new Error("it has opened files");
  };
  const one = new EngineHost({ root: vault.handle, vaultId: "v1", locks, store: { ...sharedFile().store(), close }, onStatus() {}, grace: 5 });
  await one.start();
  one.close();
  await vi.waitFor(() => expect(locks.held.size).toBe(0));
  expect((await (await tab()).host.sync()).state).toBe("idle");
});

test("settings the index can't take in show up in the status", async () => {
  const { tab, file } = world({ "a.md": "alpha", "Private/b.md": "beta" });
  const { host, seen } = await tab();
  await host.sync();
  file.db.transaction = () => {
    throw malformed();
  };
  await expect(host.configure({ ...OFF, excluded: ["Private"] })).rejects.toThrow(/malformed/);
  expect(seen.at(-1)).toMatchObject({ state: "error", problem: "other", message: expect.stringMatching(/Rebuild it in Settings/) });
  expect(await host.rebuild()).toMatchObject({ state: "idle", notes: 1 });
});

test("an index too broken to count is still reported, and replaced by a rebuild", async () => {
  const { tab, file } = world();
  const { host, seen } = await tab();
  await host.sync();
  file.db.selectValue = file.db.transaction = () => {
    throw malformed();
  };
  expect(await host.sync()).toMatchObject({ state: "error", problem: "other", message: expect.stringMatching(/Rebuild it in Settings/) });
  expect(seen.at(-1)!.state).toBe("error");
  expect(await host.status()).toMatchObject({ state: "error", problem: "other" });
  expect(await host.rebuild()).toMatchObject({ state: "idle", notes: 1 });
  expect(file.erased).toBe(1);
});

test("losing the index to another tab while replacing it isn't reported as trouble", async () => {
  const { tab, vault, locks } = world();
  const { file, store } = sharedFile();
  const mine = store();
  let taken = false;
  const open = async () => {
    if (taken) throw new Error("the file is still open in another tab");
    return mine.open();
  };
  const erase = async () => {
    await (await tab()).host.takeOver();
    taken = true;
  };
  const one = new EngineHost({ root: vault.handle, vaultId: "v1", locks, store: { ...mine, open, erase }, onStatus() {}, grace: 5 });
  await one.start();
  file.db.transaction = () => {
    throw malformed();
  };
  expect(await one.rebuild()).toMatchObject({ state: "blocked", message: expect.stringMatching(/another tab/) });
});

/** The page and the worker, talking through copies as they would in Chrome. */
function wire(host: EngineHost, listen: (cb: (s: IndexStatus) => void) => void) {
  const port: EnginePort = { postMessage: () => {}, onmessage: null, onerror: null, terminate: vi.fn() };
  const receive = serve(host, (m) => queueMicrotask(() => port.onmessage?.({ data: structuredClone(m) } as MessageEvent)));
  listen((s) => port.onmessage?.({ data: structuredClone({ status: s }) } as MessageEvent));
  port.postMessage = (m) => void receive(structuredClone(m) as any);
  return port;
}

test("the page gets results, status updates and readable errors from the worker", async () => {
  const { vault, locks, file } = world({ "a.md": "alpha", "b.md": "beta" });
  let emit: (s: IndexStatus) => void = () => {};
  const host = new EngineHost({ root: vault.handle, vaultId: "v", locks, store: sharedFile().store(), onStatus: (s) => emit(s), grace: 5 });
  await host.start();
  const port = wire(host, (cb) => (emit = cb));
  const engine = connect(port);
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
  file.db.close();
  const broken = connect(wire({ search: async () => { throw new TypeError("x is undefined"); } } as any, () => {}));
  await expect(broken.search("a")).rejects.toThrow(/search index had a problem.*x is undefined/);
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

test("a stolen tab stops sending notes to the embedding service", async () => {
  const calls = stubEmbeddings();
  const { tab } = world(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`${i}.md`, `note ${i}`])));
  const one = await tab();
  await one.host.configure(ON);
  await one.host.sync();
  const two = await tab();
  await two.host.takeOver();
  await new Promise((r) => setTimeout(r, 20));
  const before = calls.length;
  await new Promise((r) => setTimeout(r, 30));
  expect(calls).toHaveLength(before);
  expect(one.seen.at(-1)!.state).toBe("blocked");
});
