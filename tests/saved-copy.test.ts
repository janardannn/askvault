/** The locked copy of the notes: what is in the person's database, what never gets there, and what comes back out of it. */
import "fake-indexeddb/auto";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { createWorkspace } from "@/lib/create-workspace";
import type { Engine } from "@/lib/engine/protocol";
import type { FolderSource } from "@/lib/folder";
import { makeLock, unseal, type LockedKey } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import { remote, ServerProblem } from "@/lib/remote";
import { Safe } from "@/lib/safe";
import { keepCopy, openCopy, savedCopies, startCopy, stopCopy } from "@/lib/saved-copy";
import { excludedIn, getSettings, leaveOut } from "@/lib/settings";
import { allNotes } from "@/lib/use-vault";
import { describeVault, type KnownVault } from "@/lib/vaults";
import type { Workspace } from "@/lib/workspace";
import { device } from "./device";
import { engineHere } from "./engine-here";
import { fakeLocks, OFF } from "./engine-fakes";
import { startDesk, type FakeServer } from "./fake-server";
import { FakeFolder } from "./fake-vault";
import { watchTheWay } from "./on-the-way";

vi.mock("@/lib/engine/client", async (original) => ({ ...(await original<typeof import("@/lib/engine/client")>()), createEngine: (source: FolderSource) => engineHere(source) }));

const PASSPHRASE = "four words in a row";
const V = "vault-1";
let locked: LockedKey;
let key: CryptoKey;
let server: FakeServer;
let way: ReturnType<typeof watchTheWay>;
let vault: FakeFolder;
let engine: Engine;
let read: string[];
beforeAll(async () => void ({ saved: locked, key } = await makeLock(PASSPHRASE, 100_000)));
beforeEach(async () => {
  device()();
  ({ server } = await startDesk());
  way = watchTheWay(server);
  vi.stubGlobal("navigator", { locks: fakeLocks(), onLine: true });
  vault = new FakeFolder({ "Work/Harbour plan.md": "# Launch\nThe zebra boat sails in spring.", "Work/Berths.md": "Four berths are free.", "Health/Doctor visit.md": "The giraffe pills are blue." }, "Fjord");
  engine = await openEngine();
});
afterEach(() => void vi.unstubAllGlobals());

async function openEngine(source: FolderSource = { kind: "handle", handle: vault.handle }) {
  const made = await engineHere(source);
  await made.configure(OFF); // the copy has to keep to the rules by itself, whatever the engine lists
  await made.sync();
  read = [];
  return { ...made, readNote: async (...args: Parameters<Engine["readNote"]>) => (read.push(args[0]), made.readNote(...args)) };
}
async function keep(over: Partial<Parameters<typeof keepCopy>[0]> = {}) {
  await engine.sync();
  return keepCopy({ remote, key, vaultId: V, label: "Fjord", notes: await allNotes(engine), engine, signal: new AbortController().signal, ...over });
}
/** Every chunk that is in the database, on the list or not, opened as only the person can. */
async function inDatabase(vaultId = V): Promise<string> {
  const ids = server.ids("chunk").filter((id) => id.startsWith(`${vaultId}.`));
  return (await Promise.all(ids.map(async (id) => JSON.stringify(await unseal(key, `chunk/${id}`, server.data("chunk", id)))))).join("\n");
}
const packs = () => server.ids("chunk").filter((id) => !id.endsWith(".list")).sort();
const paths = (copy: Awaited<ReturnType<typeof openCopy>>) => copy?.source.files.map((f) => f.path).sort();
const manyNotes = (n: number) => {
  for (let i = 0; i < n; i++) vault.write(`Log/Day ${i}.md`, `Day ${i} at sea.`, i + 1);
};

// ---- folders that are left out --------------------------------------------------

test("a note in a left-out folder is never in the copy, even when it is on the list of notes, and it isn't read for it either", async () => {
  leaveOut(V, ["Health"]);
  expect((await allNotes(engine)).map((n) => n.path)).toContain("Health/Doctor visit.md"); // the engine hasn't heard of it yet
  await keep();
  expect(await inDatabase()).toContain("zebra");
  expect(await inDatabase()).not.toMatch(/giraffe|Health|Doctor/);
  expect(read).not.toContain("Health/Doctor visit.md");
});

test("the one list that all vaults used to share counts for the copy as well", async () => {
  server.put("setting", "settings", { excluded: ["health"] });
  await startDesk(server);
  await keep();
  expect(await inDatabase()).toContain("zebra");
  expect(await inDatabase()).not.toContain("giraffe");
});

test("a folder that is left out later leaves the database, and the notes beside it stay", async () => {
  await keep();
  expect(await inDatabase()).toContain("giraffe");
  leaveOut(V, ["Health"]);
  await keep();
  expect(await inDatabase()).not.toMatch(/giraffe|Health|Doctor/);
  expect(paths(await openCopy(remote, key, V))).toEqual(["Work/Berths.md", "Work/Harbour plan.md"]);
});

test("a folder that is left out while a save is going on doesn't get in, and nothing of it is left lying about", async () => {
  await keep();
  // two new notes, each too long to share a pack, and the folder is left out after the first is saved
  for (const name of ["one", "two"]) vault.write(`Diary/${name}.md`, `ostrich ${name} ${"x".repeat(400_000)}`);
  const stop = new AbortController();
  const { readNote } = engine;
  engine.readNote = async (path, o) => {
    if (path === "Diary/two.md") (leaveOut(V, ["Diary"]), stop.abort()); // as the page does
    return readNote(path, o);
  };
  await expect(keep({ signal: stop.signal })).rejects.toThrow();
  await keep();
  expect(await inDatabase()).toContain("zebra");
  expect(await inDatabase()).not.toContain("ostrich");
});

test("when everything is left out, nothing stays in the database", async () => {
  await keep();
  leaveOut(V, ["Health", "Work"]);
  await keep();
  expect(await inDatabase()).not.toMatch(/zebra|giraffe|Berths|Doctor/);
  expect(await openCopy(remote, key, V)).toBeNull();
});

// ---- the same notes as another vault ----------------------------------------------

/** Opens the folder the way the page does. */
async function openVault(known: KnownVault[], opts: Partial<Parameters<typeof createWorkspace>[0]> = {}): Promise<Workspace> {
  const ws = await createWorkspace({ folder: { kind: "handle", handle: vault.handle }, known, saveVault: () => {}, getModel: () => "a/b", ...opts });
  await ws.engine.configure(OFF);
  await ws.engine.sync();
  return ws;
}
const keepOf = async (ws: Workspace) => keepCopy({ remote, key, vaultId: ws.vaultId, label: "Fjord", notes: await allNotes(ws.engine), engine: ws.engine, signal: new AbortController().signal });
const elsewhere = () => describeVault("other-computer", "Fjord", [...vault.files.keys()], []);

test("a folder that only another vault with the same notes leaves out isn't in the copy of this one", async () => {
  leaveOut("other-computer", ["Health"]);
  const ws = await openVault([elsewhere()]); // nobody says whether it is the same vault
  expect(ws.vaultId).not.toBe("other-computer");
  await keepOf(ws);
  expect(await inDatabase(ws.vaultId)).toContain("zebra");
  expect(await inDatabase(ws.vaultId)).not.toContain("giraffe");
});

test("what another vault with the same notes has left out since the copy was saved can't be read from the copy", async () => {
  await keep();
  leaveOut("other-computer", ["Health"]);
  const copy = (await openCopy(remote, key, V))!;
  const ws = await openVault([elsewhere(), { ...elsewhere(), id: V }], { folder: null, copy });
  expect(ws).toMatchObject({ vaultId: V, copy: { missing: 0 } });
  expect(excludedIn(getSettings(), V)).toEqual(["Health"]);
});

// ---- what leaves the browser ------------------------------------------------------

test("nothing readable is ever sent: no words, no titles, no paths and not the folder's name", async () => {
  await keep();
  vault.write("Work/Harbour plan.md", "The zebra boat waits for summer.");
  await keep();
  await openCopy(remote, key, V);
  await savedCopies(remote);
  await stopCopy(remote, V);
  expect(way.sent.filter((s) => s.what.startsWith("PUT") && s.body.includes('"chunk"')).length).toBeGreaterThan(3);
  expect(await way.readable()).not.toMatch(/zebra|giraffe|berth|Harbour|Doctor|Health|Work|Fjord|\.md/i);
  expect(await way.readable()).not.toContain(PASSPHRASE);
});

// ---- keeping up -------------------------------------------------------------------

test("the second time, unchanged notes aren't read or saved again. Only the date is", async () => {
  await keep();
  const before = packs();
  const at = (await openCopy(remote, key, V))!.at;
  way.sent.length = read.length = 0;
  const kept = await keep();
  expect(kept).toMatchObject({ written: 0, notes: 3 });
  expect(read).toEqual([]);
  expect(way.sent.filter((s) => s.what.startsWith("PUT")).map((s) => JSON.parse(s.body).id)).toEqual([`${V}.list`]);
  expect(packs()).toEqual(before);
  expect((await openCopy(remote, key, V))!.at).toBeGreaterThanOrEqual(at);
});

test("a changed note replaces its own pack and no other, and its old words are gone", async () => {
  manyNotes(150);
  await keep();
  const before = packs();
  expect(before.length).toBeGreaterThan(2);
  vault.write("Log/Day 7.md", "Day 7 with a pelican.");
  read.length = 0;
  await keep();
  expect(before.filter((id) => !packs().includes(id))).toHaveLength(1);
  expect(read.length).toBeLessThanOrEqual(60);
  expect(await inDatabase()).toContain("pelican");
  expect(await inDatabase()).not.toContain("Day 7 at sea");
});

test("the chunks of a deleted note go", async () => {
  await keep();
  vault.files.delete("Health/Doctor visit.md");
  await keep();
  expect(await inDatabase()).toContain("zebra");
  expect(await inDatabase()).not.toMatch(/giraffe|Doctor/);
});

test("an empty list of notes, as from a disk that isn't there, takes nothing out of the copy", async () => {
  await keep();
  const before = server.everything();
  await keep({ notes: [] });
  expect(paths(await openCopy(remote, key, V))).toHaveLength(3);
  expect(server.everything()).toBe(before);
});

test("no answer from the server for a moment doesn't make it start from the beginning", async () => {
  await keep();
  const before = packs();
  read.length = 0;
  const { read: readItems } = server.remote;
  server.remote.read = async (items) => {
    server.remote.read = readItems;
    throw new ServerProblem("database", "Made up: your database is waking up.", 503);
  };
  await expect(keep()).rejects.toThrow("waking up");
  await keep();
  expect(read).toEqual([]);
  expect(packs()).toEqual(before);
});

test("notes that can't be read right now stay as they were saved", async () => {
  await keep();
  vault.write("Work/Berths.md", "Now five.");
  await keep({ engine: { ...engine, readNote: async () => Promise.reject(new Error("The folder is gone.")) } });
  expect(await inDatabase()).toContain("Four berths are free.");
  expect(paths(await openCopy(remote, key, V))).toHaveLength(3);
});

// ---- opening it --------------------------------------------------------------------

test("with the passphrase the copy opens in another browser and can be searched, read and listed", async () => {
  await new LockedItems(remote, "lock").save("key", JSON.stringify(locked));
  await keep();
  device()();
  const safe = new Safe(remote, "ada");
  expect(await safe.look()).toEqual({ is: "closed" });
  await safe.open(PASSPHRASE, false);
  const copy = (await openCopy(remote, (safe.state as { key: CryptoKey }).key, V))!;
  expect(copy).toMatchObject({ vaultId: V, missing: 0, source: { kind: "files", name: "Fjord" } });

  const ws = await openVault([], { folder: null, copy });
  expect((await ws.engine.search("zebra")).map((h) => h.path)).toEqual(["Work/Harbour plan.md"]);
  expect((await ws.engine.readNote("Health/Doctor visit.md")).content).toContain("giraffe pills");
  const [note] = (await ws.engine.listNotes({ folder: "Work", sort: "path" })).notes;
  expect(note).toMatchObject({ path: "Work/Berths.md", modifiedAt: new Date(1_700_000_000_000).toISOString() });
});

test("a wrong passphrase is said in plain words, and opens nothing", async () => {
  await new LockedItems(remote, "lock").save("key", JSON.stringify(locked));
  const safe = new Safe(remote, "ada");
  await safe.look();
  await expect(safe.open("four words in a bow", false)).rejects.toThrow("That passphrase isn’t right.");
  expect(safe.state).toEqual({ is: "closed" });
  await keep();
  const { key: other } = await makeLock("something else here", 100_000);
  await expect(openCopy(remote, other, V)).rejects.toThrow("This couldn’t be opened with your passphrase.");
});

test("damaged parts are counted, and the rest still opens", async () => {
  manyNotes(150);
  await keep();
  const [first, second] = packs();
  server.put("chunk", first, "AAAA");
  server.put("chunk", second, server.data("chunk", packs()[2])); // a whole one, but in another one's place
  const steps: number[] = [];
  const copy = (await openCopy(remote, key, V, (done) => steps.push(done)))!;
  expect(copy.missing).toBeGreaterThan(30);
  expect(copy.missing + copy.source.files.length).toBe(153);
  expect(steps.at(-1)).toBe(packs().length);
  expect(new Set(paths(copy)).size).toBe(copy.source.files.length);
});

test("a folder that was left out since isn't in what is opened, also before its chunks are deleted", async () => {
  await keep();
  leaveOut(V, ["Health"]);
  const copy = (await openCopy(remote, key, V))!;
  expect(paths(copy)).toEqual(["Work/Berths.md", "Work/Harbour plan.md"]);
  expect(copy.missing).toBe(0); // nobody has to worry about these
});

// ---- having one or not -------------------------------------------------------------

test("without the passphrase it is still known which copies there are, the newest first", async () => {
  expect(await savedCopies(remote)).toEqual([]);
  await keep();
  await new Promise((r) => setTimeout(r, 5));
  await keep({ vaultId: "vault-2" });
  const copies = await savedCopies(remote);
  expect(copies.map((c) => c.vaultId)).toEqual(["vault-2", V]);
  expect(copies[0].at).toBeGreaterThan(copies[1].at);
});

test("switching it off deletes every chunk of this vault, and of no other", async () => {
  startCopy(V);
  startCopy("vault-2");
  startCopy(V);
  expect(getSettings().copies).toEqual([V, "vault-2"]);
  await keep();
  await keep({ vaultId: "vault-2" });
  await stopCopy(remote, V);
  expect(getSettings().copies).toEqual(["vault-2"]);
  expect(await inDatabase(V)).toBe("");
  expect((await savedCopies(remote)).map((c) => c.vaultId)).toEqual(["vault-2"]);
  expect(paths(await openCopy(remote, key, "vault-2"))).toHaveLength(3);
  expect(await openCopy(remote, key, V)).toBeNull();
});

test("a copy that is deleted while it is being saved doesn't come back", async () => {
  startCopy(V);
  const stop = new AbortController();
  const { save } = server.remote;
  let arrive = () => {};
  const isOnItsWay = new Promise<void>((began) => {
    server.remote.save = async (item) => {
      server.remote.save = save;
      began();
      await new Promise<void>((done) => (arrive = done));
      return save(item);
    };
  });
  const saving = keep({ signal: stop.signal }).catch(() => {});
  await isOnItsWay;
  const deleting = stopCopy(remote, V);
  stop.abort(); // the page notices that nobody wants it any more
  await new Promise((r) => setTimeout(r, 20));
  arrive();
  await Promise.all([saving, deleting]);
  expect(server.ids("chunk")).toEqual([]);
});
