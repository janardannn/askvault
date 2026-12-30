/** Chats, reports, readings and pictures are locked before they leave the browser, and what was saved before that is locked later. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Desk } from "@/lib/desk";
import { makeLock, seal, type LockedKey } from "@/lib/lock";
import { dropChats, LockedRemote, type Opened } from "@/lib/locked-remote";
import { FakeServer } from "./fake-server";

const KINDS = ["chat", "report", "progress", "picture"] as const;
const SECRET = "The heron nests by the old mill";
const chat = (id: string, text = SECRET) => ({ id, title: text, messages: [{ text }] });

let server: FakeServer;
let made: { saved: LockedKey; key: CryptoKey };
let mine: Opened;
let desks: Desk[] = [];
const put = (kind: string, id: string) => JSON.parse(server.rows.get(`${kind}/${id}`)!.body!);
const useLock = ({ saved }: { saved: LockedKey }) => server.put("lock", "key", JSON.stringify(saved));
const soon = (ms: number) => new Promise<void>((done) => setTimeout(done, Math.min(ms, 5)));

/** One more browser. Without a key it is one that is still locked. */
async function browser(opened: Opened | null = mine) {
  const remote = new LockedRemote(server.remote);
  const desk = new Desk(remote, { wait: soon, channel: null });
  desks.push(desk);
  if (opened) remote.use(opened);
  await desk.open();
  if (opened) await desk.loaded("chat");
  return { desk, remote };
}
const saved = (desk: Desk) => vi.waitFor(() => expect(desk.unsaved().count).toBe(0));

beforeEach(async () => {
  server = new FakeServer();
  made = await makeLock("a fine passphrase", 100_000);
  mine = { key: made.key, lock: made.saved.id };
  useLock(made);
});
afterEach(async () => {
  for (const desk of desks) await desk.close();
  desks = [];
});

test("the server never sees a word of what is saved, and another browser with the passphrase sees all of it", async () => {
  const one = await browser();
  for (const kind of KINDS) await one.desk.change(kind, "a", () => chat("a"));
  await one.desk.change("setting", "settings", () => ({ ready: true }));
  await saved(one.desk);
  expect(JSON.stringify(server.saves)).not.toContain("heron");
  expect(server.everything()).not.toContain("heron");
  for (const kind of KINDS) expect(put(kind, "a")).toMatch(/^[\w+/]+=*$/);
  expect(put("setting", "settings")).toEqual({ ready: true }); // the server doesn't mind these

  const two = await browser();
  for (const kind of KINDS) expect(await two.desk.get(kind, "a")).toEqual(chat("a"));
  await two.desk.change("chat", "a", () => chat("a", "Changed there"));
  await saved(two.desk);
  await one.desk.refresh();
  expect(await one.desk.get("chat", "a")).toEqual(chat("a", "Changed there"));
});

test("the same thing locked twice looks different, and one put in the place of another doesn't open", async () => {
  const { desk } = await browser();
  await desk.change("chat", "a", () => chat("a"));
  await desk.change("chat", "b", () => chat("a"));
  await saved(desk);
  expect(put("chat", "a")).not.toBe(put("chat", "b"));
  server.put("chat", "b", put("chat", "a"));
  server.put("report", "a", put("chat", "a"));
  const other = await browser();
  expect(await other.desk.list("chat")).toEqual([chat("a")]);
  expect(other.desk.damaged()).toEqual(expect.arrayContaining([{ kind: "chat", id: "b" }, { kind: "report", id: "a" }]));
});

test("before the passphrase is given, settings are there and no chat is, although they were asked for already", async () => {
  server.put("setting", "settings", { ready: true });
  server.put("chat", "locked", await seal(mine.key, "chat/locked", chat("locked")));
  server.put("chat", "plain", chat("plain"));
  const { desk, remote } = await browser(null);
  expect(await desk.get("setting", "settings")).toEqual({ ready: true });
  await vi.waitFor(() => expect(server.requests.some((r) => r.what === "items" && r.about === "chat,report")).toBe(true));
  await new Promise((r) => setTimeout(r, 30));
  expect(desk.peek("chat", "locked")).toBeNull();
  expect(desk.peek("chat", "plain")).toBeNull();
  remote.use(mine);
  await desk.loaded("chat");
  expect(await desk.list("chat")).toHaveLength(2);
});

test("two browsers that change the same chat both get the open one back from the clash", async () => {
  const [one, two] = [await browser(), await browser()];
  await one.desk.change("chat", "a", () => ({ list: ["one"] }));
  await saved(one.desk);
  await two.desk.change<{ list: string[] }>("chat", "a", (now) => ({ list: [...(now?.list ?? []), "two"] }));
  await saved(two.desk);
  await one.desk.refresh();
  expect(await one.desk.get("chat", "a")).toEqual({ list: ["one", "two"] });
  expect(server.everything()).not.toContain("two\"");
});

test("a save whose answer got lost counts once, although it was locked anew", async () => {
  const { desk } = await browser();
  server.loseReplies = 1;
  await desk.change("chat", "a", () => chat("a"));
  await saved(desk);
  expect(server.saves.filter((s) => s.kind === "chat")).toHaveLength(2);
  expect(server.rows.get("chat/a")!.version).toBe(1);
  expect(await (await browser()).desk.get("chat", "a")).toEqual(chat("a"));
});

test("what can't be opened is left as it is", async () => {
  const other = await makeLock("somebody else's", 100_000);
  const sealed = await seal(other.key, "chat/a", chat("a"));
  server.put("chat", "a", sealed);
  const { desk } = await browser();
  await expect(desk.get("chat", "a")).rejects.toThrow("damaged");
  await expect(desk.change("chat", "a", () => chat("a", "over it"))).rejects.toThrow("damaged");
  expect(put("chat", "a")).toBe(sealed);
});

// ---- what was saved before -------------------------------------------------------------

test("chats from before are locked as they come by, without anybody hearing of a change", async () => {
  for (const id of ["a", "b", "c", "d", "e"]) server.put("chat", id, chat(id));
  server.put("report", "r", chat("r"));
  const heard = vi.fn();
  const remote = new LockedRemote(server.remote);
  const desk = new Desk(remote, { wait: soon, channel: null });
  desks.push(desk);
  remote.use(mine);
  await desk.open();
  await desk.loaded("chat");
  desk.onChange(heard);
  await vi.waitFor(() => expect(server.everything()).not.toContain("heron"));
  expect(await desk.list("chat")).toHaveLength(5);
  await vi.waitFor(() => expect(desk.savedAt("chat", "e")).toBe(server.rows.get("chat/e")!.at));
  expect(heard).not.toHaveBeenCalled();
  // and it can be changed at once, without a clash
  const before = server.saves.length;
  await desk.change("chat", "a", () => chat("a", "New"));
  await saved(desk);
  expect(server.saves).toHaveLength(before + 1);
});

test("all of it is gone through once, also what nobody opens, and never again with the same lock", async () => {
  for (const kind of KINDS) server.put(kind, "a", chat("a"));
  server.put("chat", "damaged", chat("damaged"));
  server.damaged.add("chat/damaged");
  server.delete("chat", "gone");
  const first = await browser();
  expect(await first.remote.lockAll()).toBe(true);
  for (const kind of KINDS) expect(typeof put(kind, "a")).toBe("string");
  expect(server.rows.get("chat/damaged")!.version).toBe(1);
  expect(server.rows.get("chat/gone")!.gone).toBe(true);
  expect(put("lock", "all")).toBe(mine.lock);

  server.requests = [];
  const again = await browser();
  expect(await again.remote.lockAll()).toBe(false);
  expect(server.requests.filter((r) => r.what === "items")).toHaveLength(2); // the desk's own
  for (const kind of KINDS) expect(await again.desk.get(kind, "a")).toEqual(chat("a"));
});

test("whoever has no chats yet hears nothing about it", async () => {
  expect(await (await browser()).remote.lockAll()).toBe(false);
  expect(put("lock", "all")).toBe(mine.lock);
});

test("a tab from before that still saves is noticed, and everything is gone through again", async () => {
  await (await browser()).remote.lockAll();
  server.put("chat", "late", chat("late"));
  server.put("picture", "late", chat("late")); // which no list ever shows
  const { remote } = await browser();
  expect(await remote.lockAll()).toBe(false);
  expect(server.everything()).not.toContain("heron");
});

test("when some can't be locked it says so, and the next time they are", async () => {
  for (const id of ["a", "b"]) server.put("chat", id, chat(id));
  server.put("picture", "p", chat("p"));
  const { remote } = await browser();
  await vi.waitFor(() => expect(typeof put("chat", "b")).toBe("string"));
  const { save } = server.remote;
  server.remote.save = async (s) => (s.kind === "picture" ? Promise.reject(new Error("No network.")) : save(s));
  await expect(remote.lockAll()).rejects.toThrow("aren’t locked yet");
  expect(server.ids("lock")).toEqual(["key"]);
  server.remote.save = save;
  expect(await remote.lockAll()).toBe(true);
  expect(server.everything()).not.toContain("heron");
});

test("one that comes late from an old tab and can't be locked is said as well", async () => {
  await (await browser()).remote.lockAll();
  server.put("chat", "late", chat("late"));
  const { save } = server.remote;
  let tried = 0;
  server.remote.save = async (s) => (s.kind === "chat" ? (tried++, Promise.reject(new Error("No network."))) : save(s));
  const { remote } = await browser();
  await vi.waitFor(() => expect(tried).toBeGreaterThan(0));
  await new Promise((done) => setTimeout(done, 20)); // it has failed before anybody asks
  await expect(remote.lockAll()).rejects.toThrow("aren’t locked yet");
  server.remote.save = save;
  expect(await remote.lockAll()).toBe(false);
  expect(server.everything()).not.toContain("heron");
});

test("locking never writes over what somebody saved in the meantime", async () => {
  server.put("chat", "a", chat("a", "Old"));
  const { save } = server.remote;
  let isFirst = true;
  server.remote.save = async (s) => {
    if (isFirst && s.kind === "chat") {
      isFirst = false;
      server.put("chat", "a", chat("a", "Newer, from an old tab"));
    }
    return save(s);
  };
  const { desk, remote } = await browser();
  await remote.lockAll();
  await vi.waitFor(() => expect(typeof put("chat", "a")).toBe("string"));
  await desk.refresh();
  expect(await desk.get("chat", "a")).toEqual(chat("a", "Newer, from an old tab"));
});

// ---- another lock ----------------------------------------------------------------------

test("nothing is saved with a lock that is gone, and what was typed is saved once the new one is open", async () => {
  const { desk, remote } = await browser();
  await desk.change("chat", "a", () => chat("a"));
  await saved(desk);
  remote.onOtherLock = vi.fn();
  const next = await makeLock("a new passphrase", 100_000);
  await dropChats(server.remote);
  useLock(next);

  await desk.change("chat", "new", () => chat("new", "Typed meanwhile"));
  await vi.waitFor(() => expect(desk.unsaved()).toMatchObject({ count: 1, code: "other-lock" }));
  expect(remote.onOtherLock).toHaveBeenCalled();
  expect(server.ids("chat")).toEqual([]);

  const opened = { key: next.key, lock: next.saved.id };
  expect(remote.use(opened)).toBe(true);
  expect(remote.use({ ...opened })).toBe(false);
  desk.retry();
  await saved(desk);
  await desk.refresh();
  expect(await desk.list("chat")).toEqual([chat("new", "Typed meanwhile")]); // the old ones don't come back
  expect(await (await browser(opened)).desk.list("chat")).toEqual([chat("new", "Typed meanwhile")]);
});

test("dropping them deletes all of them, locked or not, also one that is saved right then, and nothing else", async () => {
  const { desk } = await browser();
  for (const kind of KINDS) await desk.change(kind, "a", () => chat("a"));
  await desk.change("setting", "settings", () => ({ ready: true }));
  await saved(desk);
  for (let i = 0; i < 20; i++) server.put("chat", `plain${i}`, chat("plain"));
  const { save } = server.remote;
  let isFirst = true;
  server.remote.save = async (s) => {
    if (isFirst && s.id === "plain7") {
      isFirst = false;
      server.put("chat", "plain7", chat("plain7", "Quicker"));
    }
    return save(s);
  };
  await dropChats(server.remote);
  for (const kind of KINDS) expect(server.ids(kind)).toEqual([]);
  expect(server.ids("setting")).toEqual(["settings"]);
  expect(server.ids("lock")).toEqual(["key"]);
});
