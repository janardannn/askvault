import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteChat, getChat, listChats, putChat, renameChat } from "@/lib/chats";
import { deleteReport, getReport, listReports, putReport, updateReport } from "@/lib/reports";
import { createStorage } from "@/lib/storage";
import type { Storage } from "@/lib/storage/types";
import { FakeFolder } from "./fake-vault";
import { chat, device, report, uuid } from "./storage-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */
const vault = new FakeFolder({ "a.md": "secret note" }, "Garden");
let open: Storage[] = [];
beforeEach(() => {
  device()();
});
afterEach(() => {
  open.forEach((s) => s.close());
  open = [];
  vi.unstubAllGlobals();
});
function start(v: FileSystemDirectoryHandle = vault.handle) {
  const s = createStorage({ vault: v, getSecrets: () => ({ openrouter: "key-for-tests" }) });
  open.push(s);
  return s;
}
const names = (f: FakeFolder) => [...f.files.keys()].sort();
const json = (f: FakeFolder, path: string) => JSON.parse(f.files.get(path)!.text);

test("chats and reports are saved as files other apps can read", async () => {
  const data = new FakeFolder({}, "Data", true);
  const [c, r] = [chat(), report()];
  await putChat(c);
  await putReport(r);
  const storage = start();
  await storage.connectFolder(data.handle);
  expect(names(data)).toEqual([`chats/${c.id}.json`, `reports/${r.id}.json`, "reports/Pricing over time.md"].sort());
  expect(json(data, `chats/${c.id}.json`)).toEqual(c);
  const text = data.files.get("reports/Pricing over time.md")!.text;
  expect(text).toContain("# Pricing over time");
  expect(text).toContain("> we raised it to twelve");
  expect(storage.status().folder).toMatchObject({ name: "Data", state: "ready" });
  expect(storage.status().folder!.lastSync).toBeGreaterThan(0);
});

test("a second device picks up chats, reports and deletions from the same folder", async () => {
  const data = new FakeFolder({}, "Data", true);
  const [one, two] = [device(), device()];
  const [c, r] = [chat(), report()];
  one();
  await putChat(c);
  await putReport(r);
  const first = start();
  await first.connectFolder(data.handle);
  first.close();

  two();
  const second = start();
  const incoming = vi.fn();
  second.onIncoming(incoming);
  await second.connectFolder(data.handle);
  expect(await getChat(c.id)).toEqual(c);
  expect(await getReport(r.id)).toEqual(r); // the file name kept in the JSON isn't part of the report
  expect(incoming).toHaveBeenCalled();
  await deleteChat(c.id);
  await deleteReport(r.id);
  await second.syncNow();
  expect(names(data)).toEqual(["deletions.json"]);
  second.close();

  one();
  const again = start();
  await again.connectFolder(data.handle);
  expect(await listChats()).toEqual([]);
  expect(await listReports()).toEqual([]);
});

test("a rename carries over and moves the readable file", async () => {
  const data = new FakeFolder({}, "Data", true);
  const [c, r] = [chat(), report()];
  await putChat(c);
  await putReport(r);
  const storage = start();
  await storage.connectFolder(data.handle);
  await renameChat(c.id, "Tea");
  await updateReport(r.id, (x) => ({ ...x, title: "What we charge" }));
  await storage.syncNow();
  expect(json(data, `chats/${c.id}.json`).title).toBe("Tea");
  expect(names(data).filter((n) => n.endsWith(".md"))).toEqual(["reports/What we charge.md"]);
});

test("files askvault didn't make are never read in, changed or removed", async () => {
  const mine = {
    "reports/Pricing over time.md": "my own page",
    "chats/shopping.json": '{"eggs": 6}',
    "chats/readme.txt": "hello",
    "notes.md": "x",
  };
  const data = new FakeFolder(mine, "Data", true);
  const r = report();
  await putReport(r);
  const storage = start();
  await storage.connectFolder(data.handle);
  expect(names(data)).toContain("reports/Pricing over time (2).md");
  await deleteReport(r.id);
  await storage.syncNow();
  for (const [path, text] of Object.entries(mine)) expect(data.files.get(path)?.text).toBe(text);
  expect(names(data)).toEqual([...Object.keys(mine), "deletions.json"].sort());
  expect(await listChats()).toEqual([]);
});

test("two reports with the same title each get a file", async () => {
  const data = new FakeFolder({}, "Data", true);
  await putReport(report({ title: "Plan: a/b?" }));
  await putReport(report({ title: "Plan: a/b?" }));
  await start().connectFolder(data.handle);
  const pages = names(data).filter((n) => n.endsWith(".md"));
  expect(pages).toHaveLength(2);
  for (const p of pages) expect(p.split("/")).toHaveLength(2);
});

test("a crafted file can't write outside its folder or bring in something broken", async () => {
  const evil = chat({ id: "../../escape", updatedAt: 9e12 });
  const id = uuid();
  const other = uuid();
  const data = new FakeFolder({
    [`chats/${id}.json`]: JSON.stringify({ ...evil }), // the id inside isn't the file's
    [`chats/${other}.json`]: "{ not json",
    [`chats/${uuid()}.json`]: JSON.stringify({ ...chat(), messages: "none" }),
    [`reports/${uuid()}.json`]: JSON.stringify({ id: "x" }),
    "deletions.json": JSON.stringify([{ kind: "chat", id: "../x", at: 9e12 }, "junk", { kind: "vault", id: "a", at: 1 }]),
  }, "Data", true);
  const good = chat();
  await putChat(good);
  const storage = start();
  await storage.connectFolder(data.handle);
  expect((await listChats()).map((c) => c.id)).toEqual([good.id]);
  expect(names(data)).toContain(`chats/${good.id}.json`); // the rest still works
  expect(names(data).every((n) => /^(chats|reports)\/[^/]+$|^deletions\.json$/.test(n))).toBe(true);
  expect(data.files.get(`chats/${other}.json`)!.text).toBe("{ not json");
  expect(storage.status().folder).toMatchObject({ state: "ready", message: expect.stringMatching(/couldn't be read/) });
});

test("a crafted report can't have another file overwritten or deleted", async () => {
  const r = report({ updatedAt: 500 });
  const data = new FakeFolder({ "reports/diary.md": "mine", [`reports/${r.id}.json`]: JSON.stringify({ ...r, markdownFile: "diary.md" }) }, "Data", true);
  const storage = start();
  await storage.connectFolder(data.handle);
  expect((await getReport(r.id))?.title).toBe(r.title);
  await updateReport(r.id, (x) => ({ ...x, title: "New name" }));
  await storage.syncNow();
  await deleteReport(r.id);
  await storage.syncNow();
  expect(names(data)).toEqual(["deletions.json", "reports/diary.md"]);
  expect(data.files.get("reports/diary.md")!.text).toBe("mine");
});

test("the vault, a folder inside it and a folder around it are refused", async () => {
  const outer = new FakeFolder({ "Vault/a.md": "x", "Vault/Deep/b.md": "x", "Other/c.md": "x" }, "Outer", true);
  const inside = await outer.handle.getDirectoryHandle("Vault");
  const storage = start(inside);
  await expect(storage.connectFolder(await outer.handle.getDirectoryHandle("Vault"))).rejects.toThrow(/is your vault/);
  await expect(storage.connectFolder(await inside.getDirectoryHandle("Deep"))).rejects.toThrow(/inside your vault/);
  await expect(storage.connectFolder(outer.handle)).rejects.toThrow(/contains your vault/);
  expect(names(outer)).toHaveLength(3);
  expect(storage.status().folder).toBeNull();
  await storage.connectFolder(await outer.handle.getDirectoryHandle("Other"));
  expect(storage.status().folder?.state).toBe("ready");
});

/** Folder handles can be saved in Chrome, but the fake ones can't be copied. */
function savableHandles() {
  const real = structuredClone;
  const isHandle = (v: any) => v?.kind === "directory" && "__folder" in v;
  vi.stubGlobal("structuredClone", (v: any) => (isHandle(v) ? v : real(v)));
}

test("the folder is remembered, and Chrome asking again is shown rather than hidden", async () => {
  savableHandles();
  const data = new FakeFolder({}, "Data", true);
  await start().connectFolder(data.handle);
  open.pop()!.close();

  await putChat(chat());
  data.revoked = true;
  const storage = start();
  await storage.syncNow();
  expect(storage.status().folder).toMatchObject({ name: "Data", state: "needs-permission", message: expect.stringMatching(/permission/) });
  expect(names(data)).toEqual([]);
  expect(await storage.reopenFolder()).toBe(false);
  data.revoked = false;
  expect(await storage.reopenFolder()).toBe(true);
  await storage.syncNow();
  expect(storage.status().folder?.state).toBe("ready");
  expect(names(data)).toHaveLength(1);
});

test("a remembered folder that is now the vault is not written to", async () => {
  savableHandles();
  const data = new FakeFolder({}, "Data", true);
  await start().connectFolder(data.handle);
  open.pop()!.close();
  await putChat(chat());
  const storage = start(data.handle); // the user opened their data folder as a vault
  await storage.syncNow();
  expect(storage.status().folder).toMatchObject({ state: "error", message: expect.stringMatching(/your vault/) });
  expect(names(data)).toEqual([]);
});

test("disconnecting leaves the files and forgets the folder", async () => {
  savableHandles();
  const data = new FakeFolder({}, "Data", true);
  await putChat(chat());
  const storage = start();
  await storage.connectFolder(data.handle);
  await storage.disconnectFolder();
  expect(storage.status().folder).toBeNull();
  expect(names(data)).toHaveLength(1);
  await putChat(chat());
  const next = start();
  await next.syncNow();
  expect(next.status().folder).toBeNull();
  expect(names(data)).toHaveLength(1);
});

test("a failing folder never loses or blocks local chats", async () => {
  const data = new FakeFolder({}, "Data", true);
  const storage = start();
  await storage.connectFolder(data.handle);
  const c = chat();
  await putChat(c);
  data.revoked = true;
  await storage.syncNow();
  expect(await getChat(c.id)).toEqual(c);
  data.revoked = false;
  await storage.syncNow();
  expect(names(data)).toEqual([`chats/${c.id}.json`]);
});

test("a report that is still running isn't copied until it stops", async () => {
  const data = new FakeFolder({}, "Data", true);
  const r = report({ state: "running", markdown: "" });
  await putReport(r);
  const storage = start();
  await storage.connectFolder(data.handle);
  expect(names(data)).toEqual([]);
  await updateReport(r.id, (x) => ({ ...x, state: "paused" }));
  await storage.syncNow();
  expect(names(data)).toEqual([`reports/${r.id}.json`]); // nothing readable to save yet
});

test("overlapping calls share a sync, and one more runs for a change made meanwhile", async () => {
  const data = new FakeFolder({}, "Data", true);
  const storage = start();
  await storage.connectFolder(data.handle);
  const states: string[] = [];
  storage.subscribe((s) => states.push(s.folder!.state));
  await Promise.all([storage.syncNow(), storage.syncNow(), storage.syncNow()]);
  expect(states.filter((s) => s === "syncing")).toHaveLength(1);

  const running = storage.syncNow();
  await new Promise((r) => setTimeout(r, 0));
  const c = chat();
  await putChat(c);
  await storage.syncNow();
  await running;
  expect(names(data)).toEqual([`chats/${c.id}.json`]);
});

test("it syncs by itself after a change and when the page is shown, until it is closed", async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  const data = new FakeFolder({}, "Data", true);
  const storage = start();
  await storage.connectFolder(data.handle);
  await putChat(chat());
  await vi.waitFor(() => expect(names(data)).toHaveLength(1), { timeout: 4000 });

  data.files.clear();
  page.dispatchEvent(new Event("visibilitychange"));
  await vi.waitFor(() => expect(names(data)).toHaveLength(1), { timeout: 1000 });

  storage.close();
  data.files.clear();
  page.dispatchEvent(new Event("visibilitychange"));
  await putChat(chat());
  await storage.syncNow();
  await new Promise((r) => setTimeout(r, 2200));
  expect(names(data)).toEqual([]);
});
