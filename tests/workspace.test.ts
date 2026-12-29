/** The real parts of an open vault, put together as the app does it. Only the browser and the server are played. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getChat, saveTurn } from "@/lib/chats";
import { createWorkspace } from "@/lib/create-workspace";
import type { IndexStatus } from "@/lib/engine/protocol";
import { fromInput, type FolderSource } from "@/lib/folder";
import { closeWorkspace } from "@/lib/use-workspace";
import type { KnownVault } from "@/lib/vaults";
import type { Workspace } from "@/lib/workspace";
import { fileList } from "./chosen-folder";
import { device } from "./device";
import { fakeLocks, OFF, ON, sentTexts, stubEmbeddings } from "./engine-fakes";
import { allSaved, startDesk, type FakeServer } from "./fake-server";
import { FakeFolder } from "./fake-vault";
import { stubVectors } from "./fake-vectors";

/* eslint-disable @typescript-eslint/no-explicit-any */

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
    const copy = "open" in data || data.method === "setFolder" ? data : structuredClone(data); // Node can't copy files or the made-up folder
    void this.scope.then((s) => this.live && s.onmessage({ data: copy }));
  }
  terminate() {
    this.live = false;
  }
}

const NOTES = { "Work/plan.md": "# Launch\nWe launch the harbour app in spring.", "Private/diary.md": "I dreamt of the harbour." };
let vault: FakeFolder;
let server: FakeServer;
let locks: ReturnType<typeof fakeLocks>;
let known: KnownVault[] = [];
let open: Workspace[] = [];

beforeEach(async () => {
  device()();
  ({ server } = await startDesk());
  known = [];
  vault = new FakeFolder({ ...NOTES }, "Garden");
  locks = fakeLocks();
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

const inChrome = (): FolderSource => ({ kind: "handle", handle: vault.handle });
const asList = (files: Record<string, string> = NOTES, name = "Garden") => fromInput(fileList(files, name).list);

async function openVault(folder: FolderSource = inChrome()) {
  const ws = await createWorkspace({
    folder, known, getModel: () => "a/b",
    saveVault: (v) => void (known = [v, ...known.filter((k) => k.id !== v.id)]),
    askWhich: async (maybe) => maybe[0],
  });
  open.push(ws);
  return ws;
}
const say = (id: string, text: string) =>
  saveTurn({ id, model: "a/b", vaultLabel: "Garden", messages: [{ id: "m1", role: "user", parts: [{ type: "text", text }] }] });

/** Search by meaning goes on being prepared after the notes were read. */
async function prepared({ engine }: Workspace) {
  await engine.sync();
  await vi.waitFor(async () => expect(await engine.status()).toMatchObject({ state: "idle", notes: 2, embedded: 2 }));
}

test.each([["a folder that Chrome keeps", inChrome], ["a list of files", asList]])("a vault opens from %s, is searched, keeps a chat and closes", async (_, source) => {
  const ws = await openVault(source());
  const seen: IndexStatus[] = [];
  ws.engine.onStatus((s) => seen.push(s));
  await ws.engine.configure({ ...OFF, excluded: ["Private"] });
  expect(await ws.engine.sync()).toMatchObject({ state: "idle", notes: 1 });
  expect(seen.some((s) => s.state === "indexing")).toBe(true);
  expect((await ws.engine.search("harbour")).map((h) => h.path)).toEqual(["Work/plan.md"]);
  expect((await ws.engine.readNote("Work/plan.md")).content).toContain("in spring");
  expect(await ws.analysis.list()).toEqual([]);

  const id = crypto.randomUUID();
  await say(id, "When do we launch?");
  await say(id, "And who tests it?");
  await allSaved();
  expect(server.data("chat", id)).toEqual(await getChat(id));
  expect(JSON.stringify(server.data("chat", id))).toContain("And who tests it?");

  await closeWorkspace(ws);
  await expect(ws.engine.search("harbour")).rejects.toThrow(/closed/);
  expect(locks.held.size).toBe(0);
  await say(crypto.randomUUID(), "Said after closing"); // chats don't need the vault
  await allSaved();
  expect(server.ids("chat")).toHaveLength(2);
  expect(vault.files.size).toBe(2); // and nothing was written to it
});

test("the search index leaves nothing behind in the browser", async () => {
  const written: string[] = [];
  const { setItem } = localStorage;
  localStorage.setItem = (k: string, v: string) => (written.push(k), setItem.call(localStorage, k, v));
  const getDirectory = vi.fn();
  vi.stubGlobal("navigator", { locks, onLine: true, storage: { getDirectory } });
  const ws = await openVault(asList());
  await ws.engine.configure(OFF);
  await ws.engine.sync();
  await closeWorkspace(ws);
  expect(written.filter((k) => !k.startsWith("askvault.settings"))).toEqual([]);
  expect(getDirectory).not.toHaveBeenCalled();
  const databases = (await indexedDB.databases()).map((d) => d.name);
  expect(databases.filter((name) => name !== "askvault" && name !== "askvault-folder")).toEqual([]);
});

test("closing at any moment while things are going on ends quietly", async () => {
  for (let i = 0; i < 400; i++) vault.write(`Many/${i}.md`, `note ${i} about the harbour`);
  for (const wait of [0, 1, 5, 20]) {
    const ws = await openVault();
    await say(crypto.randomUUID(), "hello");
    const busy = [ws.engine.configure(OFF), ws.engine.sync(), ws.engine.search("harbour")];
    const results = Promise.allSettled(busy);
    await new Promise((r) => setTimeout(r, wait));
    await closeWorkspace(ws);
    for (const r of await results) if (r.status === "rejected") expect(r.reason.message).toMatch(/closed/);
    expect(locks.held.size).toBe(0);
  }
  const ws = await openVault();
  await ws.engine.configure(OFF);
  expect(await ws.engine.sync()).toMatchObject({ state: "idle", notes: 402 });
});

test("two tabs search the same vault, and what one has paid for the other doesn't pay again, nor another computer", async () => {
  const calls = stubEmbeddings();
  const server = stubVectors();
  const [first, second] = [await openVault(), await openVault()];
  expect(second.vaultId).toBe(first.vaultId);
  await Promise.all([first, second].map((ws) => ws.engine.configure(ON)));
  await Promise.all([first, second].map(prepared));
  expect(sentTexts(calls)).toHaveLength(2);
  for (const ws of [first, second]) expect(await ws.engine.search("harbour", { mode: "keyword" })).toHaveLength(2);
  await closeWorkspace(first);
  await closeWorkspace(second);
  expect(server.count("PUT")).toBeGreaterThan(0);

  device()(); // nothing in this browser yet
  const elsewhere = await openVault(asList());
  expect(elsewhere.vaultId).toBe(first.vaultId);
  await elsewhere.engine.configure(ON);
  await prepared(elsewhere);
  expect(sentTexts(calls)).toHaveLength(2);
});

test("a folder that was chosen again brings in what has changed", async () => {
  const ws = await openVault(asList());
  await ws.engine.configure(OFF);
  await ws.engine.sync();
  await ws.engine.setFolder(asList({ ...NOTES, "Work/ideas.md": "A lighthouse tour." }));
  expect((await ws.engine.search("lighthouse")).map((h) => h.path)).toEqual(["Work/ideas.md"]);
  expect((await ws.engine.readNote("Work/ideas.md")).content).toContain("tour");
});

test("a search engine that can't start is an error when opening, not an endless wait", async () => {
  vi.stubGlobal("Worker", class {
    onerror: ((e: any) => void) | null = null;
    postMessage = () => queueMicrotask(() => this.onerror?.({ message: "" }));
    terminate() {}
  });
  await expect(openVault()).rejects.toThrow(/stopped working/);
});
