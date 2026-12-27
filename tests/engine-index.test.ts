import { beforeEach, expect, test, vi } from "vitest";
import { EngineCore } from "@/lib/engine/core";
import { FakeFolder } from "./fake-vault";
import { engineFor, memoryDb, OFF } from "./engine-fakes";

beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("nothing may use the network here");
  });
});
const paths = async (e: { listNotes: (q: object) => Promise<{ notes: { path: string }[] }> }) =>
  (await e.listNotes({ sort: "path" })).notes.map((n) => n.path);

test("indexes Markdown only, and skips Obsidian's own folders", async () => {
  const { engine } = await engineFor({
    "a.md": "alpha", "Work/B.MD": "beta", "pic.png": "x", "board.canvas": "{}",
    ".obsidian/x.md": "alpha", ".trash/old.md": "alpha", "Work/.git/y.md": "alpha", "Work/node_modules/z.md": "alpha",
  });
  expect(await paths(engine)).toEqual(["Work/B.MD", "a.md"]);
  expect(await engine.status()).toMatchObject({ state: "idle", notes: 2, sections: 2, embedded: 0, failed: [] });
});

test("only changed notes are read again", async () => {
  const { engine, vault, seen } = await engineFor({ "a.md": "alpha", "b.md": "beta", "c.md": "gamma" });
  vault.reads = 0;
  await engine.sync();
  expect(vault.reads).toBe(0);
  vault.write("b.md", "delta");
  await engine.sync();
  expect(vault.reads).toBe(1);
  expect(await engine.search("beta")).toEqual([]);
  // checking for changes happens on every visit, so it stays quiet when there are none
  seen.length = 0;
  await engine.sync();
  expect(seen.map((s) => s.state)).not.toContain("indexing");
  expect((await engine.search("delta"))[0].path).toBe("b.md");
});

test("deleted, moved and new notes are picked up", async () => {
  const { engine, vault } = await engineFor({ "a.md": "alpha", "Old/b.md": "beta" });
  vault.files.delete("a.md");
  vault.files.set("New/b.md", vault.files.get("Old/b.md")!);
  vault.files.delete("Old/b.md");
  vault.write("c.md", "gamma");
  const status = await engine.sync();
  expect(await paths(engine)).toEqual(["New/b.md", "c.md"]);
  expect(status).toMatchObject({ notes: 2, sections: 2 });
  expect(await engine.search("alpha")).toEqual([]);
  expect((await engine.search("beta")).map((h) => h.path)).toEqual(["New/b.md"]);
});

test("losing access keeps the index exactly as it was", async () => {
  const { engine, vault } = await engineFor({ "a.md": "alpha", "b/c.md": "beta" });
  vault.write("a.md", "changed");
  vault.revoked = true;
  const status = await engine.sync();
  expect(status).toMatchObject({ state: "error", problem: "folder", notes: 2, sections: 2 });
  expect(status.message).toMatch(/can no longer read/i);
  expect((await engine.search("alpha"))[0].path).toBe("a.md");
  vault.revoked = false;
  expect(await engine.sync()).toMatchObject({ state: "idle", notes: 2 });
  expect((await engine.search("changed"))[0].path).toBe("a.md");
});

test("losing access halfway through the walk deletes nothing", async () => {
  const { engine, vault } = await engineFor({ "a.md": "alpha", "z/c.md": "beta", "zz/d.md": "gamma" });
  const root = vault.handle as unknown as { entries: () => AsyncGenerator<[string, unknown]> };
  // the first folder answers, the next one fails
  const flaky = {
    ...root,
    async *entries() {
      for await (const [name, h] of root.entries()) {
        if (name === "zz") vault.revoked = true;
        yield [name, h];
      }
    },
  };
  (engine as unknown as { root: unknown }).root = flaky;
  expect(await engine.sync()).toMatchObject({ state: "error", notes: 3 });
  vault.revoked = false;
  expect(await paths(engine)).toEqual(["a.md", "z/c.md", "zz/d.md"]);
});

test("losing access while reading is an error, not a list of unreadable notes", async () => {
  const { engine, vault } = await engineFor({ "a.md": "alpha", "b.md": "beta" });
  vault.write("a.md", "changed");
  const file = vault.files.get("a.md")!;
  Object.defineProperty(file, "text", { get: () => { vault.revoked = true; throw Object.assign(new Error("gone"), { name: "NotAllowedError" }); } });
  // the size is worked out from the text, so losing access starts there
  expect(await engine.sync()).toMatchObject({ state: "error", notes: 2, failed: [] });
  vault.revoked = false;
  expect((await engine.search("alpha"))[0].path).toBe("a.md");
});

test("a folder left out in the middle of a sync stays out", async () => {
  const vault = new FakeFolder(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`${i % 2 ? "Private" : "Open"}/${i}.md`, "secret"])));
  const db = memoryDb();
  let chosen = false;
  const engine: EngineCore = new EngineCore({
    db, root: vault.handle,
    onStatus: (s) => { if (!s.done || chosen) return; chosen = true; void engine.configure({ ...OFF, excluded: ["Private"] }); },
  });
  await engine.sync();
  expect(chosen).toBe(true);
  expect(await engine.status()).toMatchObject({ state: "idle", notes: 200 });
  expect((await engine.findExact("secret", { folder: "Private" })).matches).toBe(0);
});

test("a missing folder is reported as missing, and nothing is dropped", async () => {
  const { engine } = await engineFor({ "a.md": "alpha" });
  (engine as unknown as { root: unknown }).root = {
    entries: () => ({ [Symbol.asyncIterator]: () => ({ next: async () => { throw Object.assign(new Error("x"), { name: "NotFoundError" }); } }) }),
  };
  const status = await engine.sync();
  expect(status).toMatchObject({ state: "error", problem: "folder", notes: 1 });
  expect(status.message).toMatch(/can't be found/);
});

test("a fault of our own isn't blamed on the folder", async () => {
  const { engine, vault, db } = await engineFor({ "a.md": "alpha" });
  vault.write("b.md", "beta");
  for (const fault of [new TypeError("x is undefined"), new RangeError("Invalid array length"), Object.assign(new Error("database or disk is full"), { name: "SQLite3Error", resultCode: 13 })]) {
    db.transaction = () => {
      throw fault;
    };
    const status = await engine.sync();
    expect(status).toMatchObject({ state: "error", problem: "other", notes: 1 });
    expect(status.message).toContain(fault.message);
    expect(status.message).not.toMatch(/folder/);
  }
});

test("a note that can't be read is reported and its old text stays", async () => {
  const { engine, vault } = await engineFor({ "good.md": "alpha", "bad.md": "beta" });
  vault.write("bad.md", "unreadable now");
  const bad = vault.files.get("bad.md")!;
  Object.defineProperty(bad, "text", { get: () => { throw new Error("disk error"); } });
  const status = await engine.sync();
  expect(status).toMatchObject({ state: "idle", notes: 2, failed: ["bad.md"] });
  expect((await engine.search("beta"))[0].path).toBe("bad.md");
  vault.write("bad.md", "fixed");
  expect((await engine.sync()).failed).toEqual([]);
});

test("a call during a sync gets a run that starts afterwards", async () => {
  const { engine, vault } = await engineFor({ "a.md": "alpha" });
  vault.write("b.md", "beta");
  const first = engine.sync();
  vault.write("c.md", "gamma"); // may be too late for the first run
  const [second, third] = [engine.sync(), engine.sync()];
  await first;
  expect((await second).notes).toBe(3);
  expect(await third).toEqual(await second);
  expect((await engine.search("gamma"))[0].path).toBe("c.md");
});

test("excluded folders are never indexed, and drop out as soon as they are chosen", async () => {
  const { engine, vault } = await engineFor({ "a.md": "secret plan", "Private/b.md": "secret diary", "Private notes/c.md": "secret list" });
  await engine.configure({ ...OFF, excluded: ["Private/"] });
  expect((await engine.search("secret")).map((h) => h.path).sort()).toEqual(["Private notes/c.md", "a.md"]);
  vault.write("Private/new.md", "secret");
  expect(await engine.sync()).toMatchObject({ notes: 2 });
  await engine.configure(OFF);
  expect(await engine.sync()).toMatchObject({ notes: 4 });
});

test("the index survives a restart and only reads what changed since", async () => {
  const db = memoryDb();
  const { vault } = await engineFor({ "a.md": "alpha", "b.md": "beta" }, OFF, db);
  vault.reads = 0;
  vault.write("b.md", "delta");
  const { engine } = await engineFor(vault, OFF, db);
  expect(vault.reads).toBe(1);
  expect((await engine.search("alpha"))[0].path).toBe("a.md");
  expect((await engine.status()).updatedAt).toBeGreaterThan(0);
});

test("an index from another version is rebuilt, not trusted", async () => {
  const db = memoryDb();
  const { vault } = await engineFor({ "a.md": "alpha" }, OFF, db);
  db.exec("update note set title = 'as another version wrote it'; pragma user_version = 999");
  const { engine } = await engineFor(vault, OFF, db);
  expect((await engine.listNotes()).notes[0].title).toBe("a");
});

test("rebuild reads everything again, but not when the folder can't be read", async () => {
  const { engine, vault } = await engineFor({ "a.md": "alpha", "b.md": "beta" });
  vault.reads = 0;
  expect(await engine.rebuild()).toMatchObject({ state: "idle", notes: 2, sections: 2 });
  expect(vault.reads).toBe(2);
  vault.revoked = true;
  expect(await engine.rebuild()).toMatchObject({ state: "error", notes: 2 });
});

test("there is no limit on the number of notes, and progress is reported", async () => {
  const files = Object.fromEntries(Array.from({ length: 5200 }, (_, i) => [`N/${i}.md`, `note number ${i}`]));
  const { engine, seen } = await engineFor(new FakeFolder(files));
  expect((await engine.status()).notes).toBe(5200);
  expect(seen.some((s) => s.state === "indexing" && s.total === 5200 && s.done! > 0)).toBe(true);
  expect(seen.at(-1)).toMatchObject({ state: "idle", notes: 5200 });
});
