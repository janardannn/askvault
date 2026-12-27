/** The real parts of an open vault, put together as the app does it. Only Chrome itself is played. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getChat, listChats, saveTurn } from "@/lib/chats";
import { createWorkspace } from "@/lib/create-workspace";
import type { Store } from "@/lib/engine/host";
import type { IndexStatus } from "@/lib/engine/protocol";
import { closeWorkspace } from "@/lib/use-workspace";
import type { Workspace } from "@/lib/workspace";
import { fakeLocks, OFF, sharedFile } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";
import { device } from "./storage-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */
const browser = vi.hoisted(() => ({ store: (_vaultId: string): Store => null! }));
vi.mock("@/lib/engine/opfs", () => ({ opfsStore: (vaultId: string) => browser.store(vaultId) }));

/** Runs lib/engine/worker.ts in this process. Messages are copied on the way, as in Chrome. */
class InProcess {
  onmessage: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  private live = true;
  private scope: Promise<any>;
  constructor() {
    const scope = {
      onmessage: null,
      postMessage: (data: unknown) => {
        const copy = structuredClone(data);
        queueMicrotask(() => this.live && this.onmessage?.({ data: copy }));
      },
    };
    this.scope = (async () => {
      vi.resetModules(); // every worker has its own copy of the code
      vi.stubGlobal("self", scope);
      await import("@/lib/engine/worker");
      vi.stubGlobal("self", undefined);
      return scope;
    })();
  }
  postMessage(data: any) {
    const copy = "open" in data ? data : structuredClone(data); // the made-up folder can't be copied
    void this.scope.then((s) => this.live && s.onmessage({ data: copy }));
  }
  terminate() {
    this.live = false;
  }
}

let vault: FakeFolder;
let locks: ReturnType<typeof fakeLocks>;
let index: ReturnType<typeof sharedFile>;
let open: Workspace[] = [];

beforeEach(() => {
  device()();
  vault = new FakeFolder({ "Work/plan.md": "# Launch\nWe launch the harbour app in spring.", "Private/diary.md": "I dreamt of the harbour." }, "Garden");
  locks = fakeLocks();
  index = sharedFile();
  browser.store = () => index.store();
  vi.stubGlobal("navigator", { locks, onLine: true });
  vi.stubGlobal("Worker", InProcess);
  vi.stubGlobal("fetch", () => {
    throw new Error("nothing may use the network here");
  });
});
afterEach(async () => {
  for (const ws of open.splice(0)) await closeWorkspace(ws);
  vi.unstubAllGlobals();
});

async function openVault() {
  const ws = await createWorkspace({
    handle: vault.handle, vaultId: "v1", vaultLabel: "Garden", getSecrets: () => ({ openrouter: "key-for-tests" }), getModel: () => "a/b",
  });
  open.push(ws);
  return ws;
}
const say = (id: string, text: string) =>
  saveTurn({ id, model: "a/b", vaultLabel: "Garden", messages: [{ id: "m1", role: "user", parts: [{ type: "text", text }] }] });

test("a vault opens, is searched, keeps a chat, copies it to a folder, and closes", async () => {
  const ws = await openVault();
  const seen: IndexStatus[] = [];
  ws.engine.onStatus((s) => seen.push(s));
  await ws.engine.configure({ ...OFF, excluded: ["Private"] });
  expect(await ws.engine.sync()).toMatchObject({ state: "idle", notes: 1 });
  expect(seen.some((s) => s.state === "indexing")).toBe(true);
  expect((await ws.engine.search("harbour")).map((h) => h.path)).toEqual(["Work/plan.md"]);
  expect((await ws.engine.readNote("Work/plan.md")).content).toContain("in spring");
  expect(await ws.analysis.list()).toEqual([]);

  const data = new FakeFolder({}, "Data", true);
  const id = crypto.randomUUID();
  await say(id, "When do we launch?");
  await ws.storage.connectFolder(data.handle);
  expect(JSON.parse(data.files.get(`chats/${id}.json`)!.text)).toEqual(JSON.parse(JSON.stringify(await getChat(id))));
  await say(id, "And who tests it?");
  await ws.storage.syncNow();
  expect(data.files.get(`chats/${id}.json`)!.text).toContain("And who tests it?");
  expect(ws.storage.status()).toMatchObject({ folder: { name: "Data", state: "ready" }, database: null });

  await closeWorkspace(ws);
  expect(index.file.openBy).toBeNull();
  await vi.waitFor(() => expect(locks.held.size).toBe(0));
  await expect(ws.engine.search("harbour")).rejects.toThrow(/closed/);
  await say(crypto.randomUUID(), "Said after closing");
  await ws.storage.syncNow();
  expect(data.files.size).toBe(1);
  expect(vault.files.size).toBe(2);
});

test("closing at any moment while things are going on ends quietly", async () => {
  for (let i = 0; i < 400; i++) vault.write(`Many/${i}.md`, `note ${i} about the harbour`);
  for (const wait of [0, 1, 5, 20]) {
    const ws = await openVault();
    const data = new FakeFolder({}, "Data", true);
    await say(crypto.randomUUID(), "hello");
    const busy = [ws.engine.configure(OFF), ws.engine.sync(), ws.engine.search("harbour"), ws.storage.connectFolder(data.handle)];
    const results = Promise.allSettled(busy);
    await new Promise((r) => setTimeout(r, wait));
    await closeWorkspace(ws);
    for (const r of await results) if (r.status === "rejected") expect(r.reason.message).toMatch(/closed/);
    await vi.waitFor(() => expect(locks.held.size).toBe(0));
    expect(index.file.openBy).toBeNull();
  }
  // and nothing was broken by it
  const ws = await openVault();
  expect(await ws.engine.sync()).toMatchObject({ state: "idle", notes: 402 });
});

test("the same vault in a second tab: one searches, both keep chats, and the notes can be moved over", async () => {
  const first = await openVault();
  await first.engine.configure(OFF);
  await first.engine.sync();
  const second = await openVault();
  await second.engine.configure(OFF);
  expect(await second.engine.status()).toMatchObject({ state: "blocked" });
  await expect(second.engine.search("harbour")).rejects.toThrow(/another tab/);
  await expect(second.analysis.plan("What is planned?", { kind: "filters", filters: {} })).rejects.toThrow(/another tab/);
  await say(crypto.randomUUID(), "Said in the second tab");
  expect(await listChats()).toHaveLength(1);

  const told: IndexStatus[] = [];
  first.engine.onStatus((s) => told.push(s));
  expect(await second.engine.takeOver()).toMatchObject({ state: "idle", notes: 2 });
  await vi.waitFor(() => expect(told.at(-1)).toMatchObject({ state: "blocked" }));
  await expect(first.engine.search("harbour")).rejects.toThrow(/another tab/);
  await closeWorkspace(second);
  await vi.waitFor(() => expect(locks.held.size).toBe(0));
  expect(await first.engine.sync()).toMatchObject({ state: "idle", notes: 2 });
  expect(await first.engine.search("harbour")).toHaveLength(2);
});

test("a search engine that can't start is an error when opening, not an endless wait", async () => {
  vi.stubGlobal("Worker", class {
    onerror: ((e: any) => void) | null = null;
    postMessage = () => queueMicrotask(() => this.onerror?.({ message: "" }));
    terminate() {}
  });
  await expect(openVault()).rejects.toThrow(/stopped working/);
});
