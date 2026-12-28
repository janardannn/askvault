import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteChat, getChat, importChats, listChats, putChat, renameChat, saveTurn, setChatPinned, setThorough, type StoredChat } from "@/lib/chats";
import { editedAt, listDeletions, onLocalChange, openDb, readState, writeState } from "@/lib/db";
import { deleteReport, getReport, listReports, putReport } from "@/lib/reports";
import { loadVaultHandle } from "@/lib/store";
import { thoroughIn } from "@/lib/thorough";
import type { Report } from "@/lib/analysis/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => {
  vi.useRealTimers();
});

const hello = [{ id: "m1", role: "user", parts: [{ type: "text", text: "Hello" }] }] as any;
const chat = (over: Partial<StoredChat> = {}): StoredChat => ({
  id: "c1", title: "Hello", model: "a/b", vaultLabel: "Garden", createdAt: 100, updatedAt: 100, messages: hello, ...over,
});
const report = (over: Partial<Report> = {}): Report => ({
  id: "r1", title: "Pricing", question: "Pricing?", scope: { kind: "notes", paths: [] }, model: "a/b", vaultId: "v",
  vaultLabel: "Garden", state: "done", notes: [], droppedQuotes: 0, markdown: "Text", estimatedCost: 0, cost: 0,
  createdAt: 100, updatedAt: 100, ...over,
});

/** The database exactly as the previous version of the app left it. */
async function previousVersion() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("askvault", 2);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("handles");
      req.result.createObjectStore("chats", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = db.transaction(["handles", "chats"], "readwrite");
  tx.objectStore("handles").put({ kind: "directory", name: "Garden" }, "vault");
  tx.objectStore("chats").put(chat({ id: "old1", pinned: true }));
  tx.objectStore("chats").put(chat({ id: "old2", updatedAt: 200 }));
  await new Promise((r) => (tx.oncomplete = r));
  db.close();
}

test("upgrading keeps every chat and the vault folder", async () => {
  await previousVersion();
  expect((await listChats()).map((c) => c.id)).toEqual(["old2", "old1"]);
  expect((await getChat("old1"))?.pinned).toBe(true);
  expect(await loadVaultHandle()).toMatchObject({ name: "Garden" });
  const db = await openDb();
  expect([...db.objectStoreNames].sort()).toEqual(["chats", "deletions", "handles", "reports", "state"]);
  db.close();
});

test("deleting a chat or report leaves a record that it was deleted", async () => {
  await putChat(chat());
  await putReport(report());
  const before = Date.now();
  await deleteChat("c1");
  await deleteReport("r1");
  expect(await listChats()).toEqual([]);
  expect(await getReport("r1")).toBeNull();
  const gone = await listDeletions();
  expect(gone.map((d) => [d.kind, d.id]).sort()).toEqual([["chat", "c1"], ["report", "r1"]]);
  for (const d of gone) expect(d.at).toBeGreaterThanOrEqual(before);
});

test("deleting something that isn't there records nothing", async () => {
  await deleteChat("never");
  expect(await listDeletions()).toEqual([]);
});

test("a deletion outlasts a chat stamped by a clock that runs ahead", async () => {
  const ahead = Date.now() + 86_400_000;
  await putChat(chat({ updatedAt: ahead }));
  await deleteChat("c1");
  expect((await listDeletions())[0].at).toBeGreaterThan(ahead);
});

test("an import edited after the deletion brings the chat back", async () => {
  await putChat(chat());
  await deleteChat("c1");
  const [gone] = await listDeletions();
  expect(await importChats([chat({ updatedAt: gone.at + 5, title: "Newer" })])).toEqual({ added: 1, damaged: 0 });
  expect((await getChat("c1"))?.title).toBe("Newer");
  expect(await listDeletions()).toEqual([]);
});

test("restoring a deleted chat from a backup sticks, instead of being deleted again by the next sync", async () => {
  await putChat(chat());
  await deleteChat("c1");
  const [gone] = await listDeletions();
  expect(await importChats({ chats: [chat()] })).toEqual({ added: 1, damaged: 0 });
  const back = (await getChat("c1"))!;
  expect(back.updatedAt).toBe(100); // its place in the list is unchanged
  expect(editedAt(back)).toBeGreaterThan(gone.at);
  expect(await listDeletions()).toEqual([]);
});

test("an older import never replaces a newer chat, and times that aren't numbers are ignored", async () => {
  await putChat(chat({ updatedAt: 500, title: "Mine" }));
  expect(await importChats([chat({ updatedAt: 400, title: "Theirs" })])).toEqual({ added: 0, damaged: 0 });
  expect((await getChat("c1"))?.title).toBe("Mine");
  await importChats([{ id: "c2", messages: hello, updatedAt: "yesterday", createdAt: null }]);
  expect(Number.isFinite((await getChat("c2"))?.updatedAt)).toBe(true);
});

test("renaming and pinning count as edits but don't move the chat in the list", async () => {
  await putChat(chat());
  await putChat(chat({ id: "c2", updatedAt: 200 }));
  await renameChat("c1", "Plans");
  const renamed = (await getChat("c1"))!;
  expect(editedAt(renamed)).toBeGreaterThan(100);
  await setChatPinned("c1", true);
  expect(editedAt((await getChat("c1"))!)).toBeGreaterThan(editedAt(renamed));
  expect((await listChats()).map((c) => c.id)).toEqual(["c2", "c1"]);
});

test("a message sent in a chat that was just deleted keeps the chat", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1000 });
  await putChat(chat({ updatedAt: 1000 }));
  await deleteChat("c1");
  await saveTurn({ id: "c1", messages: hello, model: "a/b", vaultLabel: "Garden" });
  expect(await getChat("c1")).not.toBeNull();
  expect(await listDeletions()).toEqual([]);
});

test("an answer that finishes after its chat was deleted leaves it deleted", async () => {
  const turn = { id: "c1", messages: hello, model: "a/b", vaultLabel: "Garden" };
  await saveTurn(turn);
  await deleteChat("c1");
  await saveTurn({ ...turn, late: true });
  expect(await getChat("c1")).toBeNull();
  expect(await listDeletions()).toHaveLength(1);

  // whichever of the two gets there first
  await saveTurn(turn);
  await Promise.all([saveTurn({ ...turn, late: true }), deleteChat("c1"), saveTurn({ ...turn, late: true }), renameChat("c1", "Back"), setChatPinned("c1", true)]);
  expect(await getChat("c1")).toBeNull();
  expect(await listDeletions()).toHaveLength(1);
});

test("damaged chats in a file are counted, and never stored", async () => {
  const bad = [
    { ...chat({ id: "b1" }), title: { a: 1 } },
    { ...chat({ id: "b2" }), messages: [{ id: "m", role: "user", parts: [{ type: "text" }] }] },
    { ...chat({ id: "../b3" }) },
    null,
  ];
  expect(await importChats([...bad, chat({ id: "ok" })])).toEqual({ added: 1, damaged: 4 });
  expect((await listChats()).map((c) => c.id)).toEqual(["ok"]);
  await expect(importChats({ notes: [] })).rejects.toThrow();
});

test("a chat stored before imports were checked can still be listed", async () => {
  await putChat({ ...chat(), title: { a: 1 }, messages: [null, { id: "m", role: "user" }, ...hello] } as any);
  const [found] = await listChats();
  expect(found.title).toBe("Untitled chat");
  expect(found.messages).toEqual(hello);
});

test("reports are listed newest first", async () => {
  await putReport(report({ id: "a", createdAt: 1, updatedAt: 900 }));
  await putReport(report({ id: "b", createdAt: 2, updatedAt: 2 }));
  expect((await listReports()).map((r) => r.id)).toEqual(["b", "a"]);
});

test("small saved values survive, and changes are announced", async () => {
  await writeState("k", { a: 1 });
  expect(await readState("k")).toEqual({ a: 1 });
  await writeState("k", undefined);
  expect(await readState("k")).toBeUndefined();
  let changes = 0;
  const stop = onLocalChange(() => changes++);
  await putChat(chat());
  await deleteChat("c1");
  stop();
  await putChat(chat());
  expect(changes).toBe(2);
});

test("an older file brings back the report that a newer chat lost, and a turn never takes one away", async () => {
  const plan = (report?: string) => [...hello, { id: "a", role: "assistant", parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, ...(report && { report }) } }] }] as any;
  const held = async () => (await getChat("c1"))!.messages.map((m) => thoroughIn(m)?.report);
  await putChat(chat({ updatedAt: 500, title: "Mine", messages: plan() }));
  expect(await importChats([chat({ updatedAt: 400, title: "Theirs", messages: plan("r1") })])).toEqual({ added: 1, damaged: 0 });
  expect(await getChat("c1")).toMatchObject({ title: "Mine" });
  expect(await held()).toEqual([undefined, "r1"]);

  const more = [...plan(), { id: "m2", role: "user", parts: [{ type: "text", text: "And now?" }] }];
  expect(await saveTurn({ id: "c1", messages: more, model: "a/b", vaultLabel: "Garden" })).toHaveLength(3);
  expect(await held()).toEqual([undefined, "r1", undefined]);
  expect(await setThorough("c1", "a", { scope: { kind: "relevant" }, off: ["x.md"] })).toMatchObject({ report: "r1" });
  expect(await setThorough("c1", "nowhere", { scope: { kind: "relevant" } })).toBeNull();
});

test("a chat whose messages are gone can be gone on with", async () => {
  await putChat({ ...chat(), messages: null } as never);
  const [open] = await listChats();
  await saveTurn({ id: open.id, messages: [...open.messages, ...hello], model: "a/b", vaultLabel: "Garden" });
  expect((await getChat(open.id))!.messages).toHaveLength(1);
});
