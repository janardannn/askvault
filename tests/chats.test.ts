import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteChat, getChat, importChats, listChats, putChat, renameChat, saveTurn, setChatPinned, setThorough, type StoredChat } from "@/lib/chats";
import { desk } from "@/lib/desk";
import { editedAt } from "@/lib/records";
import { deleteReport, getReport, listReports, putReport } from "@/lib/reports";
import { thoroughIn } from "@/lib/thorough";
import type { Report } from "@/lib/analysis/types";
import { allSaved, browserOn, startDesk, stopDesk, type FakeServer } from "./fake-server";

/* eslint-disable @typescript-eslint/no-explicit-any */
let server: FakeServer;
beforeEach(async () => {
  ({ server } = await startDesk());
});
afterEach(async () => {
  vi.useRealTimers();
  await stopDesk();
});
/** What was deleted, as the server has it. */
const deletions = async () => {
  await allSaved();
  return [...server.rows.values()].filter((r) => r.gone).map(({ kind, id, at }) => ({ kind, id, at }));
};

const hello = [{ id: "m1", role: "user", parts: [{ type: "text", text: "Hello" }] }] as any;
const chat = (over: Partial<StoredChat> = {}): StoredChat => ({
  id: "c1", title: "Hello", model: "a/b", vaultLabel: "Garden", createdAt: 100, updatedAt: 100, messages: hello, ...over,
});
const report = (over: Partial<Report> = {}): Report => ({
  id: "r1", title: "Pricing", question: "Pricing?", scope: { kind: "notes", paths: [] }, model: "a/b", vaultId: "v",
  vaultLabel: "Garden", state: "done", notes: [], droppedQuotes: 0, markdown: "Text", estimatedCost: 0, cost: 0,
  createdAt: 100, updatedAt: 100, ...over,
});

test("deleting a chat or report leaves a record that it was deleted", async () => {
  await putChat(chat());
  await putReport(report());
  const before = Date.now();
  await deleteChat("c1");
  await deleteReport("r1");
  expect(await listChats()).toEqual([]);
  expect(await getReport("r1")).toBeNull();
  const gone = await deletions();
  expect(gone.map((d) => [d.kind, d.id]).sort()).toEqual([["chat", "c1"], ["report", "r1"]]);
  for (const d of gone) expect(d.at).toBeGreaterThanOrEqual(before);
});

test("deleting something that isn't there records nothing", async () => {
  await deleteChat("never");
  expect(await deletions()).toEqual([]);
});

test("an import edited after the deletion brings the chat back", async () => {
  await putChat(chat());
  await deleteChat("c1");
  const [gone] = await deletions();
  expect(await importChats([chat({ updatedAt: gone.at + 5, title: "Newer" })])).toEqual({ added: 1, damaged: 0 });
  expect((await getChat("c1"))?.title).toBe("Newer");
  expect(await deletions()).toEqual([]);
});

test("restoring a deleted chat from a backup sticks, also when it is older than the deletion", async () => {
  await putChat(chat());
  await deleteChat("c1");
  const [gone] = await deletions();
  expect(await importChats({ chats: [chat()] })).toEqual({ added: 1, damaged: 0 });
  const back = (await getChat("c1"))!;
  expect(back.updatedAt).toBe(100); // its place in the list is unchanged
  expect(editedAt(back)).toBeGreaterThanOrEqual(gone.at); // the server can note the deletion a moment later than it was made
  expect(await deletions()).toEqual([]);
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
  expect(await deletions()).toEqual([]);
});

test("an answer that finishes after its chat was deleted leaves it deleted", async () => {
  const turn = { id: "c1", messages: hello, model: "a/b", vaultLabel: "Garden" };
  await saveTurn(turn);
  await deleteChat("c1");
  await saveTurn({ ...turn, late: true });
  expect(await getChat("c1")).toBeNull();
  expect(await deletions()).toHaveLength(1);

  // whichever of the two gets there first
  await saveTurn(turn);
  await Promise.all([saveTurn({ ...turn, late: true }), deleteChat("c1"), saveTurn({ ...turn, late: true }), renameChat("c1", "Back"), setChatPinned("c1", true)]);
  expect(await getChat("c1")).toBeNull();
  expect(await deletions()).toHaveLength(1);
});

test("the pictures of a chat that was deleted while its answer was written don't come back either", async () => {
  const url = `data:image/png;base64,${"A".repeat(400)}`;
  const asked = [{ id: "q", role: "user", parts: [{ type: "text", text: "What is this?" }, { type: "data-attached", data: { kind: "picture", title: "scan.png", tokens: 1, url, width: 1, height: 1 } }] }] as any;
  const turn = { id: "c1", messages: asked, model: "a/b", vaultLabel: "Garden" };
  await saveTurn(turn);
  await allSaved();
  expect(server.ids("picture")).toHaveLength(1);
  for (const kind of ["chat", "picture"] as const) for (const id of server.ids(kind)) server.delete(kind, id); // in another tab
  await desk().refresh();
  await saveTurn({ ...turn, late: true });
  await allSaved();
  expect(server.ids("chat")).toEqual([]);
  expect(server.ids("picture")).toEqual([]);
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

// ---- the same chats in two browsers -----------------------------------------

const said = (text: string) => ({ id: text, role: "user", parts: [{ type: "text", text }] }) as any;

test("a rename there and a question here are both kept", async () => {
  await putChat(chat());
  await allSaved();
  const there = await browserOn(server);
  await there.change<StoredChat>("chat", "c1", (c) => ({ ...c!, title: "Plans", titleCustom: true, pinned: true }), { sure: true });
  await saveTurn({ id: "c1", messages: [...hello, said("And now?")], model: "a/b", vaultLabel: "Garden" });
  await allSaved();
  expect(server.data("chat", "c1")).toMatchObject({ title: "Plans", pinned: true, messages: [{ id: "m1" }, { id: "And now?" }] });
  expect(await getChat("c1")).toMatchObject({ title: "Plans" });
  await there.close();
});

const say = (id: string, role: string, text = id) => ({ id, role, parts: [{ type: "text", text }] }) as any;
const idsIn = async () => (await allSaved(), server.data("chat", "c1").messages.map((m: any) => m.id));

test("what was said there at the same time isn't lost when a question is saved here", async () => {
  const start = [say("q1", "user"), say("a1", "assistant")];
  await putChat(chat({ messages: start }));
  await allSaved();
  const [q2, q3] = [[say("q2", "user"), say("a2", "assistant")], [say("q3", "user"), say("a3", "assistant")]];
  server.put("chat", "c1", { ...chat({ messages: [...start, ...q2] }), updatedAt: 500 }); // not heard of here
  const held = new Set(["q1", "a1", "q3", "a3"]);
  const turn = (messages: any[], late = false) => saveTurn({ id: "c1", messages, model: "a/b", vaultLabel: "Garden", held, late });
  await turn([...start, q3[0]]);
  expect(await idsIn()).toEqual(["q1", "a1", "q2", "a2", "q3"]);
  await turn([...start, ...q3], true);
  expect(await idsIn()).toEqual(["q1", "a1", "q2", "a2", "q3", "a3"]);
});

test("an answer that ends there later stays with its question", async () => {
  const start = [say("q1", "user"), say("a1", "assistant")];
  await putChat(chat({ messages: [...start, say("q2", "user"), say("q3", "user"), say("a3", "assistant")] }));
  await saveTurn({ id: "c1", messages: [...start, say("q2", "user"), say("a2", "assistant")], model: "a/b", vaultLabel: "Garden", held: new Set(["q1", "a1", "q2", "a2"]) });
  expect(await idsIn()).toEqual(["q1", "a1", "q2", "a2", "q3", "a3"]);
});

test("an earlier question that was edited here takes with it what came after, but not what was said there since", async () => {
  await putChat(chat({ messages: [say("q1", "user"), say("a1", "assistant"), say("q2", "user"), say("a2", "assistant"), say("q4", "user"), say("a4", "assistant")] }));
  await saveTurn({ id: "c1", messages: [say("q3", "user")], model: "a/b", vaultLabel: "Garden", held: new Set(["q1", "a1", "q2", "a2", "q3"]) });
  expect(await idsIn()).toEqual(["q4", "a4", "q3"]);
});

test("a chat deleted there stays deleted when an answer ends here, and comes back with a new question", async () => {
  const turn = { id: "c1", messages: hello, model: "a/b", vaultLabel: "Garden" };
  await saveTurn(turn);
  await allSaved();
  server.delete("chat", "c1");
  await saveTurn({ ...turn, late: true });
  await allSaved();
  expect(await getChat("c1")).toBeNull();
  expect(server.ids("chat")).toEqual([]);
  await saveTurn(turn);
  await allSaved();
  expect(server.ids("chat")).toEqual(["c1"]);
});

test("chats that can't be loaded are never taken for none", async () => {
  await putChat(chat());
  await allSaved();
  const items = server.remote.items;
  server.withheld.add("chat/c1");
  server.remote.items = (kinds, ...rest) => {
    if (kinds.includes("chat")) server.breakAfter = 0;
    return items(kinds, ...rest);
  };
  await startDesk(server, () => new Promise(() => {}));
  await expect(listChats()).rejects.toThrow("didn't load completely");
  await expect(listReports()).rejects.toThrow("didn't load completely");
  await expect(getChat("c1")).rejects.toThrow("didn't load completely");
  await expect(importChats([chat({ title: "Older" })])).rejects.toThrow("didn't load completely");
  expect(server.data("chat", "c1").title).toBe("Hello");
});
