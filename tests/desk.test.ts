/** The desk: what was loaded, and saving it without losing or repeating anything. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Desk, desk as current, setDesk } from "@/lib/desk";
import { allSaved, browserOn, FakeServer, startDesk, stopDesk } from "./fake-server";

interface Note {
  words: string[];
}
const add = (word: string) => (now: Note | undefined): Note => ({ words: [...(now?.words ?? []), word] });
const wordsAt = (server: FakeServer, id = "a") => server.data("chat", id)?.words;

/** Waits that end only when the test says so. */
function heldWaits() {
  const waits: { ms: number; end: () => void }[] = [];
  return { waits, wait: (ms: number) => new Promise<void>((end) => void waits.push({ ms, end })) };
}
const settle = () => new Promise((r) => setTimeout(r, 10));

afterEach(stopDesk);

describe("loading", () => {
  it("has settings and vaults once it is open, and lets chats come later", async () => {
    const server = new FakeServer();
    server.put("setting", "settings", { effort: "high" });
    server.put("vault", "v1", { name: "Garden" });
    server.put("chat", "a", { words: ["one"] });
    server.slow = 5;
    const { desk } = await startDesk(server);
    expect(desk.peek("setting", "settings")).toEqual({ value: { effort: "high" } });
    expect(await desk.list("vault")).toEqual([{ name: "Garden" }]);
    expect(await desk.list("chat")).toEqual([{ words: ["one"] }]);
  });

  it("gives a list only when all of it is there", async () => {
    const server = new FakeServer();
    for (let i = 0; i < 8; i++) server.put("chat", `c${i}`, { words: [String(i)] });
    server.slow = 3;
    const { desk } = await startDesk(server);
    expect(await desk.list("chat")).toHaveLength(8);
  });

  it("doesn't open without the settings", async () => {
    const server = new FakeServer();
    server.offline = true;
    const desk = new Desk(server.remote, { channel: null });
    await expect(desk.open()).rejects.toMatchObject({ code: "offline" });
    expect(desk.peek("setting", "settings")).toBeNull();
    server.offline = false;
    await desk.open();
    expect(desk.peek("setting", "settings")).toEqual({ value: null });
    await desk.close();
  });

  it("goes on by itself where a list broke off, without asking for all of it again", async () => {
    const server = new FakeServer();
    for (let i = 0; i < 5; i++) server.put("chat", `c${i}`, { words: [String(i)] });
    const desk = new Desk(server.remote, { wait: async () => {}, channel: null });
    server.put("setting", "settings", {});
    await desk.open();
    await desk.close();
    // the first list is the settings, so the break is set once that is through
    const again = new Desk(server.remote, { wait: async () => {}, channel: null });
    const items = server.remote.items;
    server.remote.items = async (kinds, ...rest) => {
      if (kinds.includes("chat")) server.breakAfter = 2;
      return items(kinds, ...rest);
    };
    server.requests = [];
    await again.open();
    await vi.waitFor(async () => expect(await again.list("chat")).toHaveLength(5));
    expect(server.requests.filter((r) => r.what === "items" && r.about?.includes("chat"))).toHaveLength(1);
    await again.close();
  });

  it("says that a list isn't there instead of giving a part of it", async () => {
    const server = new FakeServer();
    server.put("chat", "a", { words: ["one"] });
    server.withheld.add("chat/a");
    const items = server.remote.items;
    server.remote.items = (kinds, ...rest) => {
      if (kinds.includes("chat")) server.breakAfter = 0;
      return items(kinds, ...rest);
    };
    const { waits, wait } = heldWaits();
    const { desk } = await startDesk(server, wait);
    await vi.waitFor(() => expect(waits.length).toBeGreaterThan(0));
    await expect(desk.list("chat")).rejects.toThrow("didn't load completely");
    await expect(desk.get("chat", "a")).rejects.toThrow("didn't load completely");
    expect(desk.unsaved()).toMatchObject({ count: 0, problem: expect.stringContaining("didn't load completely") });
    server.withheld.clear();
    desk.retry();
    await vi.waitFor(async () => expect(await desk.list("chat")).toHaveLength(1));
    expect(desk.unsaved().problem).toBeNull();
    waits.forEach((w) => w.end());
  });

  it("reads what isn't listed at the start only when it is wanted, and knows when there is none", async () => {
    const server = new FakeServer();
    server.put("progress", "r1", { tokens: 5 });
    const { desk } = await startDesk(server);
    expect(server.count("read")).toBe(0);
    expect(await desk.get("progress", "r1")).toEqual({ tokens: 5 });
    expect(await desk.get("progress", "r2")).toBeNull();
    // cut short is not the same as nothing there
    server.withheld.add("progress/r4");
    server.put("progress", "r4", { tokens: 5 });
    await expect(desk.get("progress", "r4")).rejects.toThrow("didn't load completely");
    server.offline = true;
    await expect(desk.get("progress", "r3")).rejects.toMatchObject({ code: "offline" });
  });

  it("keeps the server's time", async () => {
    const server = new FakeServer();
    server.clock = () => Date.now() + 3_600_000;
    server.put("chat", "a", { words: [] }, 1234);
    const { desk } = await startDesk(server);
    await desk.loaded("chat");
    expect(desk.savedAt("chat", "a")).toBe(1234);
    expect(desk.savedAt("chat", "b")).toBeNull();
    expect(Math.abs(desk.now() - server.clock())).toBeLessThan(1000);
  });
});

describe("saving", () => {
  it("shows a change at once and saves it behind that", async () => {
    const { server, desk } = await startDesk();
    server.slow = 20;
    expect(await desk.change<Note>("chat", "a", add("one"))).toBe(true);
    expect(await desk.get("chat", "a")).toEqual({ words: ["one"] });
    expect(wordsAt(server)).toBeUndefined();
    expect(desk.unsaved().count).toBe(1);
    await allSaved();
    expect(wordsAt(server)).toEqual(["one"]);
    expect(desk.savedAt("chat", "a")).not.toBeNull();
  });

  it("saves the latest state only, one save at a time", async () => {
    const { server, desk } = await startDesk();
    server.slow = 15;
    for (const word of ["one", "two", "three", "four"]) await desk.change<Note>("chat", "a", add(word));
    await allSaved();
    expect(wordsAt(server)).toEqual(["one", "two", "three", "four"]);
    expect(server.saves.map((s) => (s.data as Note).words.length)).toEqual([1, 4]);
    expect(server.saves.map((s) => s.base)).toEqual([0, 1]);
  });

  it("sends the same save again when its answer was lost, and it counts once", async () => {
    const { server, desk } = await startDesk();
    server.loseReplies = 2;
    await desk.change<Note>("chat", "a", add("one"));
    await settle();
    await desk.change<Note>("chat", "a", add("two"));
    await allSaved();
    expect(wordsAt(server)).toEqual(["one", "two"]);
    const [first, second, third] = server.saves;
    expect([second, third]).toEqual([first, first]); // also with the same token
    expect(server.rows.get("chat/a")!.version).toBe(2);
  });

  it("waits 1, 2, 5, 10 and then every 30 seconds while the database is away, and goes on by itself", async () => {
    const { waits, wait } = heldWaits();
    const { server, desk } = await startDesk(new FakeServer(), wait);
    await desk.loaded("chat");
    server.problem = "database";
    const heard: number[] = [];
    desk.onUnsaved(() => heard.push(desk.unsaved().count));
    await desk.change<Note>("chat", "a", add("one"));
    for (let i = 0; i < 6; i++) {
      await vi.waitFor(() => expect(waits).toHaveLength(i + 1));
      if (i === 2) await desk.change<Note>("chat", "a", add("two")); // work goes on
      if (i < 5) waits[i].end();
    }
    expect(waits.map((w) => w.ms)).toEqual([1000, 2000, 5000, 10_000, 30_000, 30_000]);
    expect(desk.unsaved()).toEqual({ count: 1, problem: "Made up: database.", code: "database" });
    expect(await desk.get("chat", "a")).toEqual({ words: ["one", "two"] });
    server.problem = null;
    waits[5].end();
    await allSaved();
    expect(wordsAt(server)).toEqual(["one", "two"]);
    expect(desk.unsaved()).toEqual({ count: 0, problem: null, code: null });
    expect(heard).toContain(1);
    expect(heard.at(-1)).toBe(0);
  });

  it("stops trying when the person is signed out, keeps what is there, and saves it after signing in", async () => {
    const { server, desk } = await startDesk();
    server.problem = "signed-out";
    await desk.change<Note>("chat", "a", add("one"));
    await vi.waitFor(() => expect(desk.unsaved().code).toBe("signed-out"));
    const tried = server.count("save");
    await desk.change<Note>("chat", "a", add("two"));
    await desk.change<Note>("chat", "b", add("other"));
    await settle();
    expect(server.count("save")).toBe(tried);
    expect(desk.unsaved().count).toBe(2);
    expect(await desk.get("chat", "a")).toEqual({ words: ["one", "two"] });
    server.problem = null;
    desk.retry();
    await allSaved();
    expect(wordsAt(server)).toEqual(["one", "two"]);
    expect(wordsAt(server, "b")).toEqual(["other"]);
  });

  it("with `sure` resolves once it is saved, and rejects when the server says no", async () => {
    const { server, desk } = await startDesk();
    server.slow = 10;
    await desk.change<Note>("chat", "a", add("one"), { sure: true });
    expect(wordsAt(server)).toEqual(["one"]);
    server.problem = "signed-out";
    await expect(desk.change<Note>("chat", "a", add("two"), { sure: true })).rejects.toMatchObject({ code: "signed-out" });
    // also when it is known already
    await expect(desk.change<Note>("chat", "a", add("three"), { sure: true })).rejects.toMatchObject({ code: "signed-out" });
    server.problem = null;
    desk.retry();
    await allSaved();
    expect(wordsAt(server)).toEqual(["one", "two", "three"]); // the no was about saving, so nothing is lost
  });

  it("with `sure` waits while the server is away", async () => {
    const { server, desk } = await startDesk();
    server.offline = true;
    let saved = false;
    const saving = desk.change<Note>("chat", "a", add("one"), { sure: true }).then(() => (saved = true));
    await settle();
    expect(saved).toBe(false);
    server.offline = false;
    await saving;
    expect(wordsAt(server)).toEqual(["one"]);
  });

  it("doesn't let one that is too large hold up the others", async () => {
    const { server, desk } = await startDesk();
    const save = server.remote.save;
    server.remote.save = async (s) => {
      if (s.id === "big" && (s.data as Note).words.length > 1) server.problem = "too-large";
      return save(s).finally(() => (server.problem = null));
    };
    await desk.change<Note>("chat", "big", () => ({ words: ["x", "y"] }));
    await vi.waitFor(() => expect(desk.unsaved().code).toBe("too-large"));
    await desk.change<Note>("chat", "a", add("one"));
    await vi.waitFor(() => expect(wordsAt(server)).toEqual(["one"]));
    await vi.waitFor(() => expect(desk.unsaved()).toMatchObject({ count: 1, code: "too-large" }));
    await desk.change<Note>("chat", "big", () => ({ words: ["x"] }));
    await allSaved();
    expect(wordsAt(server, "big")).toEqual(["x"]);
    expect(desk.unsaved().problem).toBeNull();
  });

  it("goes on with the others when the server fails on one", async () => {
    const { server, desk } = await startDesk(new FakeServer(), (ms) => new Promise((r) => setTimeout(r, ms / 100)));
    const save = server.remote.save;
    server.remote.save = async (s) => {
      if (s.id === "bad") server.problem = "failed";
      return save(s).finally(() => (server.problem = null));
    };
    const bad = desk.change<Note>("chat", "bad", add("x"), { sure: true });
    bad.catch(() => {});
    for (let i = 0; i < 12; i++) await desk.change<Note>("chat", `c${i}`, add("one"));
    await vi.waitFor(() => expect(server.ids("chat")).toHaveLength(12));
    await expect(bad).rejects.toMatchObject({ code: "failed" });
    expect(desk.unsaved().count).toBe(1);
  });

  it("isn't changed by what the caller does with its object afterwards", async () => {
    const { server, desk } = await startDesk();
    server.slow = 10;
    const mine = { words: ["one"] };
    await desk.change<Note>("chat", "a", () => mine);
    mine.words.push("two");
    expect(await desk.get("chat", "a")).toEqual({ words: ["one"] });
    await allSaved();
    expect(wordsAt(server)).toEqual(["one"]);
  });

  it("does nothing when `next` gives null", async () => {
    const { server, desk } = await startDesk();
    expect(await desk.change("chat", "a", () => null)).toBe(false);
    expect(await desk.change("chat", "a", () => null, { sure: true })).toBe(false);
    expect(desk.unsaved().count).toBe(0);
    expect(server.count("save")).toBe(0);
  });

  it("passes on an error in `next` and changes nothing", async () => {
    const { desk } = await startDesk();
    await expect(desk.change("chat", "a", () => { throw new Error("no good"); })).rejects.toThrow("no good");
    expect(await desk.get("chat", "a")).toBeNull();
    expect(desk.unsaved().count).toBe(0);
  });
});

describe("the same thing changed in two browsers", () => {
  it("makes every unsaved change again on what came back", async () => {
    const { server, desk } = await startDesk();
    await desk.change<Note>("chat", "a", add("one"), { sure: true });
    server.put("chat", "a", { words: ["one", "theirs"] });
    server.slow = 10;
    const heard: string[] = [];
    desk.onChange((kind, id, from) => heard.push(`${kind}/${id} ${from}`));
    await desk.change<Note>("chat", "a", add("two"));
    await desk.change<Note>("chat", "a", add("three"));
    await allSaved();
    expect(wordsAt(server)).toEqual(["one", "theirs", "two", "three"]);
    expect(await desk.get("chat", "a")).toEqual({ words: ["one", "theirs", "two", "three"] });
    expect(heard).toEqual(["chat/a here", "chat/a here", "chat/a elsewhere"]);
  });

  it("tells `next` that it was deleted elsewhere, and leaves the choice to it", async () => {
    const { server, desk } = await startDesk();
    for (const id of ["a", "b"]) await desk.change<Note>("chat", id, add("one"), { sure: true });
    server.clock = () => 5000;
    server.delete("chat", "a");
    server.delete("chat", "b");
    const seen: unknown[] = [];
    await desk.change<Note>("chat", "a", (now, gone) => (seen.push(gone), gone ? null : add("two")(now)));
    expect(await desk.change<Note>("chat", "b", add("two"), { sure: true })).toBe(true);
    await allSaved();
    expect(seen).toEqual([undefined, { at: 5000 }]);
    expect(await desk.get("chat", "a")).toBeNull();
    expect(server.ids("chat")).toEqual(["b"]);
    expect(wordsAt(server, "b")).toEqual(["two"]);
  });

  it("with `sure` says so when nothing came of the change", async () => {
    const { server, desk } = await startDesk();
    await desk.change<Note>("chat", "a", add("one"), { sure: true });
    server.delete("chat", "a");
    expect(await desk.change<Note>("chat", "a", (now) => (now ? add("two")(now) : null), { sure: true })).toBe(false);
  });

  it("deletes also when it was changed elsewhere, and leaves a mark", async () => {
    const { server, desk } = await startDesk();
    await desk.change<Note>("chat", "a", add("one"), { sure: true });
    server.put("chat", "a", { words: ["one", "theirs"] });
    await desk.remove("chat", "a");
    expect(await desk.get("chat", "a")).toBeNull();
    await allSaved();
    expect(server.rows.get("chat/a")).toMatchObject({ gone: true, body: null });
  });

  it("changes something that wasn't loaded yet only after reading it", async () => {
    const server = new FakeServer();
    server.put("progress", "r", { words: ["theirs"] });
    const { desk } = await startDesk(server);
    expect(await desk.change<Note>("progress", "r", (now) => (now ? add("mine")(now) : null))).toBe(true);
    await allSaved();
    expect(server.data("progress", "r").words).toEqual(["theirs", "mine"]);
    expect(server.saves).toHaveLength(1); // and no clash was needed for it
  });

  it("saves something new without asking first, and finds out when it wasn't new", async () => {
    const server = new FakeServer();
    server.put("progress", "old", { words: ["theirs"] });
    const { desk } = await startDesk(server);
    await desk.change<Note>("progress", "new", add("mine"));
    await desk.change<Note>("progress", "old", add("mine"));
    await allSaved();
    expect([server.count("read"), server.count("versions")]).toEqual([0, 0]);
    expect(server.data("progress", "new").words).toEqual(["mine"]);
    expect(server.data("progress", "old").words).toEqual(["theirs", "mine"]);
  });

  it("holds a change to something that can't be loaded now, and makes it later", async () => {
    const server = new FakeServer();
    server.put("progress", "r", { words: ["theirs"] });
    const { desk } = await startDesk(server);
    server.offline = true;
    const changing = desk.change<Note>("progress", "r", (now) => (now ? add("mine")(now) : null));
    await settle();
    expect(desk.unsaved().count).toBe(1);
    server.offline = false;
    expect(await changing).toBe(true);
    await allSaved();
    expect(server.data("progress", "r").words).toEqual(["theirs", "mine"]);
  });
});

describe("something damaged", () => {
  it("is left out of the list, counted, and never saved over", async () => {
    const server = new FakeServer();
    server.put("chat", "good", { words: ["one"] });
    server.put("chat", "bad", { words: ["secret"] });
    server.damaged.add("chat/bad");
    const { desk } = await startDesk(server);
    expect(await desk.list("chat")).toEqual([{ words: ["one"] }]);
    expect(desk.damaged()).toEqual([{ kind: "chat", id: "bad" }]);
    await expect(desk.get("chat", "bad")).rejects.toThrow("damaged");
    expect(desk.peek("chat", "bad")).toBeNull();
    await expect(desk.change<Note>("chat", "bad", add("two"))).rejects.toThrow("damaged");
    await allSaved();
    expect(server.data("chat", "bad")).toEqual({ words: ["secret"] });
    expect(server.count("save")).toBe(0);
  });

  it("keeps a change that was shown already, and says that it isn't saved", async () => {
    const { server, desk } = await startDesk();
    await desk.change<Note>("chat", "a", add("one"), { sure: true });
    server.put("chat", "a", { words: ["theirs"] });
    server.damaged.add("chat/a");
    await desk.change<Note>("chat", "a", add("two"));
    await vi.waitFor(() => expect(desk.unsaved().problem).toMatch(/damaged/));
    expect(desk.unsaved().count).toBe(1);
    expect(await desk.get("chat", "a")).toEqual({ words: ["one", "two"] });
    expect(server.data("chat", "a")).toEqual({ words: ["theirs"] });
  });

  it("can still be deleted by the person", async () => {
    const server = new FakeServer();
    server.put("chat", "bad", {});
    server.damaged.add("chat/bad");
    const { desk } = await startDesk(server);
    await desk.loaded("chat");
    await desk.remove("chat", "bad");
    await allSaved();
    expect(desk.damaged()).toEqual([]);
    expect(server.ids("chat")).toEqual([]);
  });
});

describe("refresh", () => {
  it("brings changes, new ones and deletions, and reads nothing else", async () => {
    const { server, desk } = await startDesk();
    for (const id of ["a", "b", "c"]) await desk.change<Note>("chat", id, add("one"), { sure: true });
    server.put("chat", "a", { words: ["new words"] });
    server.delete("chat", "b");
    server.put("chat", "d", { words: ["new chat"] });
    const heard = new Set<string>();
    desk.onChange((_, id, from) => void heard.add(`${id} ${from}`));
    await desk.refresh();
    expect((await desk.list<Note>("chat")).map((n) => n.words[0]).sort()).toEqual(["new chat", "new words", "one"]);
    expect(await desk.get("chat", "b")).toBeNull();
    expect([...heard].sort()).toEqual(["a elsewhere", "b elsewhere", "d elsewhere"]);
    expect(server.requests.filter((r) => r.what === "read").map((r) => r.about)).toEqual(["chat/a,chat/d"]);
    await desk.refresh();
    expect(server.count("read")).toBe(1);
  });

  it("works when there is also something behind the passphrase, and doesn't ask about it", async () => {
    const { server, desk } = await startDesk();
    for (const kind of ["lock", "memory", "chunk"] as const) server.put(kind, "key", "locked");
    server.put("setting", "settings", { excluded: { v: ["Health"] } });
    server.put("chat", "a", { words: ["elsewhere"] });
    await desk.refresh();
    expect(desk.peek("setting", "settings")).toEqual({ value: { excluded: { v: ["Health"] } } });
    expect(await desk.list("chat")).toEqual([{ words: ["elsewhere"] }]);
  });

  it("brings what was read once and changed since", async () => {
    const server = new FakeServer();
    server.put("progress", "r", { tokens: 1 });
    const { desk } = await startDesk(server);
    await desk.get("progress", "r");
    server.put("progress", "r", { tokens: 2 });
    await desk.refresh();
    expect(await desk.get("progress", "r")).toEqual({ tokens: 2 });
  });

  it("leaves what isn't saved here yet to its own save", async () => {
    const { server, desk } = await startDesk();
    await desk.change<Note>("chat", "a", add("one"), { sure: true });
    server.put("chat", "a", { words: ["one", "theirs"] });
    server.slow = 10;
    await desk.change<Note>("chat", "a", add("two"));
    await desk.refresh();
    await allSaved();
    expect(await desk.get("chat", "a")).toEqual({ words: ["one", "theirs", "two"] });
  });

  it("doesn't take something for deleted because it is missing from the list", async () => {
    const { server, desk } = await startDesk();
    await desk.change<Note>("chat", "a", add("one"), { sure: true });
    server.rows.clear();
    await desk.refresh();
    expect(await desk.get("chat", "a")).toEqual({ words: ["one"] });
  });

  it("rejects when the server can't be asked", async () => {
    const { server, desk } = await startDesk();
    await desk.loaded("chat");
    server.offline = true;
    await expect(desk.refresh()).rejects.toMatchObject({ code: "offline" });
  });

  it("happens by itself after another tab has saved something", async () => {
    const server = new FakeServer();
    const [one, two] = [new Desk(server.remote), new Desk(server.remote)];
    await Promise.all([one.open(), two.open()]);
    await one.change("setting", "settings", () => ({ excluded: { v1: ["Private"] } }));
    await vi.waitFor(() => expect(two.peek("setting", "settings")).toEqual({ value: { excluded: { v1: ["Private"] } } }));
    await Promise.all([one.close(), two.close()]);
  });
});

describe("closing", () => {
  it("saves what is left first", async () => {
    const { server, desk } = await startDesk(new FakeServer(), (ms) => new Promise((r) => setTimeout(r, ms)));
    server.slow = 20;
    await desk.change<Note>("chat", "a", add("one"));
    await desk.close();
    expect(wordsAt(server)).toEqual(["one"]);
    await expect(desk.change<Note>("chat", "a", add("two"))).rejects.toThrow();
  });

  it("gives up after 5 seconds, and at once when the person is signed out", async () => {
    const { waits, wait } = heldWaits();
    const { server, desk } = await startDesk(new FakeServer(), wait);
    await desk.loaded("chat");
    server.offline = true;
    const sure = desk.change<Note>("chat", "a", add("one"), { sure: true });
    sure.catch(() => {});
    await vi.waitFor(() => expect(waits).toHaveLength(1));
    const closing = desk.close();
    await vi.waitFor(() => expect(waits.some((w) => w.ms === 5000)).toBe(true));
    waits.find((w) => w.ms === 5000)!.end();
    await closing;
    await expect(sure).rejects.toThrow(); // nobody waits for ever

    const second = new FakeServer();
    const other = await browserOn(second, wait);
    second.problem = "signed-out";
    await other.change<Note>("chat", "a", add("one"));
    await other.close();
  });

  it("is only in use between setDesk and setDesk(null)", async () => {
    const { desk } = await startDesk();
    expect(current()).toBe(desk);
    setDesk(null);
    expect(() => current()).toThrow();
  });
});
