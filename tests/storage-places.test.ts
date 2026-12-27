import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteChat, listChats, putChat } from "@/lib/chats";
import { DB_NAME } from "@/lib/db";
import { changePassphrase, saveSecrets, unlockSecrets } from "@/lib/secrets";
import { createStorage } from "@/lib/storage";
import type { Storage } from "@/lib/storage/types";
import { FakeFolder } from "./fake-vault";
import { chat, device, fakeTurso, savableHandles } from "./storage-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */
const PASS = "a passphrase for tests";
const vault = new FakeFolder({ "a.md": "secret note" }, "Garden");
let db: ReturnType<typeof fakeTurso>;
let open: Storage[] = [];
beforeEach(() => {
  db = fakeTurso();
  savableHandles();
});
afterEach(() => {
  open.forEach((s) => s.close());
  open = [];
  vi.unstubAllGlobals();
});

/** Another tab of the browser the code is running in. */
async function tab(pass = PASS) {
  if (!localStorage.getItem("askvault.keyBlob")) await saveSecrets({ openrouter: "key-for-tests" }, pass);
  const secrets = await unlockSecrets(pass);
  const storage = createStorage({ vault: vault.handle, getSecrets: () => secrets });
  open.push(storage);
  return storage;
}
const cfg = () => ({ url: db.url, token: db.token });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const files = (f: FakeFolder) => [...f.files.keys()].filter((n) => n !== "deletions.json");
/** A disk on which opening a file takes a moment, as on a real one. */
const slow = (folder: any): any => ({
  ...folder,
  getDirectoryHandle: async (name: string, opts: any) => slow(await folder.getDirectoryHandle(name, opts)),
  getFileHandle: async (name: string, opts: any) => (await tick(1), folder.getFileHandle(name, opts)),
});
const chatRows = () => db.rows().filter((r) => r.kind === "chat");
async function chats(n: number) {
  for (let i = 0; i < n; i++) await putChat(chat({ title: `Chat ${i}` }));
}
/** Runs `then` at the first request that contains `text`, before it is answered. */
function whenSent(text: string, then: () => unknown) {
  const real = globalThis.fetch;
  let waiting = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (waiting && String(init.body).includes(text)) {
      waiting = false;
      await then();
    }
    return real(url, init);
  });
}

test("a sync asked for while another is just ending is never lost", async () => {
  device()();
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  await putChat(chat());
  for (let steps = 0; steps < 25; steps++) {
    const data = new FakeFolder({}, "Data", true);
    const storage = await tab();
    await storage.connectFolder(data.handle);
    let asked = false;
    const off = storage.subscribe(async (s) => {
      if (s.folder?.state !== "ready") return;
      off();
      for (let i = 0; i < steps; i++) await null;
      data.files.clear(); // only a sync that starts after this can put the file back
      page.dispatchEvent(new Event("visibilitychange"));
      asked = true;
    });
    void storage.syncNow();
    await vi.waitFor(() => expect(asked && files(data).length, `${steps} steps after the end`).toBe(1), { timeout: 500 });
    storage.close();
  }
});

test("disconnecting the folder in the middle of a sync stops the writing", async () => {
  device()();
  await chats(40);
  const data = new FakeFolder({}, "Data", true);
  const storage = await tab();
  const connecting = storage.connectFolder(slow(data.handle));
  await vi.waitFor(() => expect(files(data).length).toBeGreaterThan(2), { interval: 1 });
  await storage.disconnectFolder();
  const written = files(data).length;
  await connecting;
  await tick(20);
  expect(files(data).length).toBeLessThanOrEqual(written + 1); // the one that was under way
  expect(files(data).length).toBeLessThan(40);
  expect(storage.status().folder).toBeNull();
  expect((await tab()).status().folder).toBeNull();
});

test("choosing another folder in the middle of a sync leaves the first alone", async () => {
  device()();
  await chats(30);
  const [first, second] = [new FakeFolder({}, "First", true), new FakeFolder({}, "Second", true)];
  const storage = await tab();
  const connecting = storage.connectFolder(slow(first.handle));
  await vi.waitFor(() => expect(files(first).length).toBeGreaterThan(2), { interval: 1 });
  await storage.connectFolder(second.handle);
  await connecting;
  expect(files(first).length).toBeLessThan(30);
  expect(files(second)).toHaveLength(30);
  expect(storage.status().folder).toMatchObject({ name: "Second", state: "ready", lastSync: expect.any(Number) });
});

test("closing in the middle of a sync writes nothing more, in the folder or in this browser", async () => {
  const [one, two] = [device(), device()];
  one();
  await chats(40);
  await (await tab()).connectDatabase(cfg(), PASS);
  await vi.waitFor(() => expect(chatRows()).toHaveLength(40));
  open.pop()!.close();

  two();
  const storage = await tab();
  await storage.connectDatabase(cfg(), PASS);
  await vi.waitFor(async () => expect((await listChats()).length).toBeGreaterThan(2), { interval: 1 });
  storage.close();
  // what "Remove everything" does next
  await new Promise((resolve) => (indexedDB.deleteDatabase(DB_NAME).onsuccess = resolve));
  await tick(50);
  expect(await listChats()).toEqual([]);
});

test("a folder connected, changed or disconnected in one tab is the same in the others", async () => {
  device()();
  const [first, second] = [new FakeFolder({}, "First", true), new FakeFolder({}, "Second", true)];
  const [a, b] = [await tab(), await tab()];
  await b.syncNow();
  await a.connectFolder(first.handle);
  await vi.waitFor(() => expect(b.status().folder?.name).toBe("First"));
  await a.connectFolder(second.handle);
  await vi.waitFor(() => expect(b.status().folder?.name).toBe("Second"));
  await a.disconnectFolder();
  await vi.waitFor(() => expect(b.status().folder).toBeNull());
  await putChat(chat());
  await b.syncNow();
  expect([...files(first), ...files(second)]).toEqual([]);
});

test("a database disconnected in one tab isn't used by the others any more", async () => {
  device()();
  await (await tab()).connectDatabase(cfg(), PASS);
  open.pop()!.close();
  const [a, b] = [await tab(), await tab()];
  await b.syncNow();
  expect(b.status().database?.state).toBe("ready");
  await a.disconnectDatabase(PASS, { deleteRemote: false });
  await vi.waitFor(() => expect(b.status().database).toBeNull());
  await putChat(chat());
  await b.syncNow();
  expect(chatRows()).toEqual([]);
});

test("the last of two new passphrases counts, even when the first was still being sent", async () => {
  device()();
  const storage = await tab();
  await storage.connectDatabase(cfg(), PASS);
  await storage.syncNow();
  db.instead = () => {
    throw new TypeError("Failed to fetch");
  };
  await changePassphrase(PASS, "the second passphrase");
  await expect(storage.passphraseChanged("the second passphrase")).rejects.toThrow(/reach/);
  db.instead = null;
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let sending = false;
  whenSent("UPDATE", () => ((sending = true), held));
  const syncing = storage.syncNow(); // carries the lock made with the second one
  await vi.waitFor(() => expect(sending).toBe(true));
  await changePassphrase("the second passphrase", "the third passphrase");
  const changed = storage.passphraseChanged("the third passphrase");
  await tick(20);
  release();
  await Promise.all([syncing, changed]);
  await storage.syncNow();
  open.pop()!.close();

  device()();
  const other = await tab("the third passphrase");
  await expect(other.connectDatabase(cfg(), "the third passphrase")).resolves.toBeTruthy();
});

test("a passphrase changed in a tab that doesn't know about the database still reaches it", async () => {
  device()();
  const [a, b] = [await tab(), await tab()];
  await a.connectDatabase(cfg(), PASS);
  await changePassphrase(PASS, "the new passphrase");
  await b.passphraseChanged("the new passphrase");
  open.splice(0).forEach((s) => s.close());
  device()();
  await expect((await tab("the new passphrase")).connectDatabase(cfg(), "the new passphrase")).resolves.toBeTruthy();
});

test("a new passphrase that can't be sent because the copy was deleted says exactly that", async () => {
  device()();
  const storage = await tab();
  await storage.connectDatabase(cfg(), PASS);
  await storage.syncNow();
  db.sql("DROP TABLE askvault_items");
  await changePassphrase(PASS, "the new passphrase");
  await expect(storage.passphraseChanged("the new passphrase")).rejects.toThrow(/no longer holds/);
  await storage.syncNow();
  expect(storage.status().database).toMatchObject({ state: "error", message: expect.stringMatching(/no longer holds/) });
});

test("trouble with this browser's own storage isn't blamed on the folder or the database", async () => {
  device()();
  const data = new FakeFolder({}, "Data", true);
  const storage = await tab();
  await storage.connectDatabase(cfg(), PASS);
  await storage.connectFolder(data.handle);
  await storage.syncNow();
  const real = indexedDB;
  vi.stubGlobal("indexedDB", { open: () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); } });
  await storage.syncNow();
  for (const place of [storage.status().folder, storage.status().database]) {
    expect(place).toMatchObject({ state: "error", message: expect.stringMatching(/in this browser/) });
    expect(place!.message).not.toMatch(/folder|database/);
  }
  vi.stubGlobal("indexedDB", real);
  await storage.syncNow();
  expect(storage.status()).toMatchObject({ folder: { state: "ready" }, database: { state: "ready" } });
});

test("what arrived before trouble is shown at once", async () => {
  const [one, two] = [device(), device()];
  one();
  const all = [chat(), chat(), chat()];
  for (const c of all) await putChat(c);
  await (await tab()).connectDatabase(cfg(), PASS);
  await vi.waitFor(() => expect(chatRows()).toHaveLength(3));
  open.pop()!.close();

  two();
  const storage = await tab();
  const incoming = vi.fn();
  storage.onIncoming(incoming);
  let puts = 0;
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args: any) {
    if (this.name === "chats" && ++puts === 3) throw new Error("disk is full");
    return put.apply(this, args);
  });
  await storage.connectDatabase(cfg(), PASS);
  await storage.syncNow();
  spy.mockRestore();
  expect((await listChats()).length).toBeGreaterThan(0);
  expect(incoming).toHaveBeenCalled();
});

test("a folder and a database that both bring things in are done after a few rounds", async () => {
  const [one, two] = [device(), device()];
  one();
  await chats(3);
  const deleted = chat();
  await putChat(deleted);
  await (await tab()).connectDatabase(cfg(), PASS);
  await vi.waitFor(() => expect(chatRows()).toHaveLength(4));
  await deleteChat(deleted.id);
  await open[0].syncNow();
  open.pop()!.close();

  two();
  await chats(2);
  const there = [chat({ title: "From the folder" }), { ...deleted, title: "An old copy" }];
  const data = new FakeFolder(Object.fromEntries(there.map((c) => [`chats/${c.id}.json`, JSON.stringify(c)])), "Data", true);
  const storage = await tab();
  const states: string[] = [];
  storage.subscribe((s) => states.push(`${s.folder?.state} ${s.database?.state}`));
  await storage.connectFolder(data.handle);
  await storage.connectDatabase(cfg(), PASS);
  await storage.syncNow();
  expect(states.filter((s) => /syncing/.test(s)).length).toBeLessThan(12);
  expect((await listChats()).map((c) => c.title).sort()).toEqual(["Chat 0", "Chat 0", "Chat 1", "Chat 1", "Chat 2", "From the folder"]);
  expect(files(data)).toHaveLength(6);
  expect(chatRows().filter((r) => !r.deleted)).toHaveLength(6);
});
