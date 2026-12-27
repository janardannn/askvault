import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteChat, getChat, listChats, putChat, renameChat } from "@/lib/chats";
import { deleteReport, getReport, listReports, putReport, updateReport } from "@/lib/reports";
import { createStorage } from "@/lib/storage";
import type { Storage } from "@/lib/storage/types";
import { FakeFolder } from "./fake-vault";
import { chat, device, macDisk, report, savableHandles, uuid } from "./storage-fakes";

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

const disks: [string, (f: FakeFolder) => any][] = [["tells capitals apart", (f) => f.handle], ["ignores capitals and accents", (f) => macDisk(f.handle)]];
const pages = (f: FakeFolder) => names(f).filter((n) => n.endsWith(".md"));

test.each(disks)("on a disk that %s, a report renamed by capitals or accents keeps its readable file", async (_, disk) => {
  const data = new FakeFolder({}, "Data", true);
  const r = report({ title: "plan for cafe\u0301" });
  await putReport(r);
  const storage = start();
  await storage.connectFolder(disk(data));
  expect(pages(data)).toEqual(["reports/plan for cafe\u0301.md"]);
  for (const title of ["Plan for cafe\u0301", "Plan for caf\u00e9", "Plan", "PLAN", "Something else"]) {
    await updateReport(r.id, (x) => ({ ...x, title }));
    await storage.syncNow();
    expect(pages(data)).toEqual([`reports/${title}.md`]);
    expect(data.files.get(`reports/${title}.md`)!.text).toContain(title);
  }
  await deleteReport(r.id);
  await storage.syncNow();
  expect(names(data)).toEqual(["deletions.json"]);
});

test.each(disks)("on a disk that %s, reports whose titles differ only by capitals or accents each keep a file", async (_, disk) => {
  const data = new FakeFolder({ "reports/RESUME.md": "my own page" }, "Data", true);
  const all = ["plan", "Plan", "PLAN", "re\u0301sume\u0301", "R\u00e9sum\u00e9", "Resume"].map((title) => report({ title }));
  for (const r of all) await putReport(r);
  const storage = start();
  await storage.connectFolder(disk(data));
  const own = () => pages(data).filter((n) => n !== "reports/RESUME.md");
  const folded = () => new Set(own().map((n) => n.normalize("NFC").toLowerCase()));
  expect(own()).toHaveLength(6);
  expect(folded().size).toBe(6); // so the folder can move to any other disk
  const [a, b] = all;
  await updateReport(a.id, (x) => ({ ...x, title: "PLan" }));
  await updateReport(b.id, (x) => ({ ...x, title: "plAN" }));
  await storage.syncNow();
  await storage.syncNow();
  expect(own()).toHaveLength(6);
  expect(folded().size).toBe(6);
  for (const r of all) expect(own().filter((n) => data.files.get(n)!.text.startsWith(`---\naskvault: ${r.id}\n`))).toHaveLength(1);
  await deleteReport(a.id);
  await storage.syncNow();
  expect(own()).toHaveLength(5);
  expect(data.files.get("reports/RESUME.md")!.text).toBe("my own page");
});

test("a name Chrome refuses still gets a readable file, and only one", async () => {
  const data = new FakeFolder({}, "Data", true);
  const picky = (folder: any): any => ({
    ...folder,
    getDirectoryHandle: async (name: string, opts: any) => picky(await folder.getDirectoryHandle(name, opts)),
    getFileHandle: async (name: string, opts: any) => {
      if (/^Odd/.test(name)) throw new TypeError("Name is not allowed.");
      return folder.getFileHandle(name, opts);
    },
  });
  const r = report({ title: "Fine" });
  await putReport(r);
  const storage = start();
  await storage.connectFolder(picky(data.handle));
  await updateReport(r.id, (x) => ({ ...x, title: "Odd" }));
  await storage.syncNow();
  expect(pages(data)).toEqual([`reports/Report ${r.id.slice(0, 8)}.md`]);
  expect(storage.status().folder).toMatchObject({ state: "ready", message: undefined });
});

test("one file that can't be read is left alone, and everything else still syncs", async () => {
  const [there, stuck, gone] = [chat({ title: "There" }), chat({ title: "Only online" }), chat({ title: "Vanishes" })];
  const data = new FakeFolder(Object.fromEntries([there, stuck, gone].map((c) => [`chats/${c.id}.json`, JSON.stringify(c)])), "Data", true);
  const flaky = (folder: any): any => ({
    ...folder,
    getDirectoryHandle: async (name: string, opts: any) => flaky(await folder.getDirectoryHandle(name, opts)),
    async *entries() {
      for await (const [name, handle] of folder.entries()) {
        const fault = name.startsWith(stuck.id) ? "NotReadableError" : name.startsWith(gone.id) ? "NotFoundError" : null;
        const getFile = async () => { throw Object.assign(new Error("x"), { name: fault }); };
        yield [name, fault ? { ...handle, getFile } : handle];
      }
    },
  });
  const mine = chat({ title: "Here" });
  await putChat(mine);
  const storage = start();
  await storage.connectFolder(flaky(data.handle));
  expect((await listChats()).map((c) => c.title).sort()).toEqual(["Here", "There"]);
  expect(names(data)).toContain(`chats/${mine.id}.json`);
  expect(JSON.parse(data.files.get(`chats/${stuck.id}.json`)!.text).title).toBe("Only online");
  expect(storage.status().folder).toMatchObject({ state: "ready", message: expect.stringMatching(/^2 items there couldn't be read/) });
});

test("a folder that is gone is reported even when there is nothing to save, and comes back", async () => {
  const data = new FakeFolder({}, "Data", true);
  let missing = false;
  const lost = () => Object.assign(new Error("x"), { name: "NotFoundError" });
  const usb: any = {
    ...(data.handle as any),
    async *entries() {
      if (missing) throw lost();
      yield* (data.handle as any).entries();
    },
    getDirectoryHandle: async (name: string, opts: any) => {
      if (missing) throw lost();
      return data.handle.getDirectoryHandle(name, opts);
    },
  };
  const storage = start();
  await storage.connectFolder(usb);
  missing = true;
  await storage.syncNow();
  expect(storage.status().folder).toMatchObject({ state: "error", message: expect.stringMatching(/can't be found/) });
  const c = chat();
  await putChat(c);
  await storage.syncNow();
  expect(await getChat(c.id)).toEqual(c); // a folder that is gone isn't an empty one
  missing = false;
  await storage.syncNow();
  expect(storage.status().folder?.state).toBe("ready");
  expect(names(data)).toEqual([`chats/${c.id}.json`]);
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
