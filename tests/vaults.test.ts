/** Telling vaults apart, and what is left out of them, on several computers and in every browser. */

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createWorkspace, NO_VAULT, type WorkspaceOptions } from "@/lib/create-workspace";
import { createEngine } from "@/lib/engine/client";
import { hasNotes, noNotes } from "@/lib/engine/none";
import type { FolderSource } from "@/lib/folder";
import { fromInput } from "@/lib/folder";
import { ensureReadPermission, forgetFolders, keepFolder, keptFolders, lastFolder, vaultIn } from "@/lib/folder-store";
import { excludedIn, getSettings, leaveOut } from "@/lib/settings";
import { decide, describeVault, recognise, sampleOf, type KnownVault } from "@/lib/vaults";
import { fileList } from "./chosen-folder";
import { startDesk } from "./fake-server";
import { FakeFolder } from "./fake-vault";

/* eslint-disable @typescript-eslint/no-explicit-any */
vi.mock("@/lib/engine/client", () => ({ createEngine: vi.fn(async () => ({ ...noNotes })) }));

const paths = (from: number, to: number, prefix = "Notes") => Array.from({ length: to - from }, (_, i) => `${prefix}/${from + i}.md`);
const vault = (id: string, name: string, all: string[], openedAt = 1): KnownVault => describeVault(id, name, all, [], openedAt);

// ---- what is it? -----------------------------------------------------------------

test("a sample says nothing about the notes, and is always the same", () => {
  const all = paths(0, 1000);
  expect(sampleOf(all)).toHaveLength(300);
  expect(sampleOf([...all].reverse())).toEqual(sampleOf(all));
  expect(sampleOf(all).join()).not.toMatch(/Notes|\.md/);
  // macOS stores accents in two ways, and another computer may differ in capitals
  expect(sampleOf(["Café/Été.md"])).toEqual(sampleOf(["café/été.md".normalize("NFD")]));
  expect(describeVault("v", "N", ["a.md", "Private/b.md"], ["private"], 5)).toEqual({ id: "v", name: "N", notes: 1, sample: sampleOf(["a.md"]), openedAt: 5 });
});

test("the same name with at least 60 % of the sample, or any name with 90 %, is the same vault", () => {
  const known = [vault("v", "Garden", paths(0, 200)), vault("w", "Work", paths(0, 200, "Work"))];
  expect(recognise("Garden", paths(0, 200), known)).toEqual({ same: known[0] });
  expect(recognise("garden", paths(80, 900), known)).toEqual({ same: known[0] });
  expect(recognise("Garden", paths(81, 900), known)).toEqual({ ask: [known[0]] });
  expect(recognise("Renamed", paths(20, 900), known)).toEqual({ same: known[0] });
  expect(recognise("Renamed", paths(21, 900), known)).toEqual({ new: true });
});

test("the same name with less in common asks, and with next to nothing is new", () => {
  const known = [vault("v", "Garden", paths(0, 200))];
  expect(recognise("Garden", paths(190, 900), known)).toEqual({ ask: known });
  expect(recognise("Garden", paths(191, 900), known)).toEqual({ new: true });
  expect(recognise("Garden", paths(0, 200), [])).toEqual({ new: true });
});

test("a small vault always asks, because a few names can be the same by chance", () => {
  const small = vault("v", "Notes", ["Welcome.md"]);
  expect(recognise("Notes", ["Welcome.md"], [small])).toEqual({ ask: [small] });
  expect(recognise("Notes", ["Other.md"], [small])).toEqual({ ask: [small] });
  expect(recognise("Diary", ["Welcome.md"], [small])).toEqual({ ask: [small] });
  expect(recognise("Diary", ["Other.md"], [small])).toEqual({ new: true });
  // a folder that hasn't been copied completely yet
  const large = vault("w", "Garden", paths(0, 200));
  expect(recognise("Garden", paths(0, 5), [large])).toEqual({ ask: [large] });
  expect(recognise("Garden", [], [large])).toEqual({ ask: [large] });
});

test("among copies the one with this name counts, and otherwise the person decides, the last opened first", () => {
  const known = [vault("old", "Garden 2", paths(0, 200), 1), vault("new", "Garden 3", paths(0, 200), 2), vault("own", "Garden", paths(0, 200), 0)];
  expect(recognise("Garden", paths(0, 200), known)).toEqual({ same: known[2] });
  expect(recognise("Garden 9", paths(0, 200), known.slice(0, 2))).toEqual({ ask: [known[1], known[0]] });
});

test("a folder that was opened here before settles a doubt, but not against the notes", () => {
  const a = vault("a", "Garden", paths(0, 200));
  const b = vault("b", "Work", paths(0, 200, "Work"));
  const known = [a, b];
  expect(decide("Garden", paths(150, 300), known, null)).toEqual({ ask: [a] });
  expect(decide("Garden", paths(150, 300), known, "a")).toEqual({ id: "a", isCertain: true });
  expect(decide("Garden", paths(0, 200), known, "a")).toEqual({ id: "a", isCertain: true });
  expect(decide("Garden", paths(0, 200, "Work"), known, "a")).toEqual({ ask: [b, a] });
  expect(decide("Garden", paths(0, 200, "New"), known, "a")).toEqual({ id: "a", isCertain: false });
  expect(decide("Garden", null, known, "a")).toEqual({ id: "a", isCertain: false });
  expect(decide("Garden", null, known, null)).toEqual({ ask: [a] });
  expect(decide("Other", null, known, null)).toEqual({ new: true });
  expect(decide("Garden", paths(0, 9), [], "gone")).toEqual({ id: "gone", isCertain: false });
});

// ---- opening them -----------------------------------------------------------------

/** One account, whose vaults are known on every computer. */
let known: KnownVault[] = [];
const save = (v: KnownVault) => void (known = [...known.filter((k) => k.id !== v.id), v]);

const disk = new Map<string, FakeFolder>();
const handles = new Map<string, any>();
/** As in Chrome, a handle is only a place on the disk, whatever stands there now. */
function handleFor(path: string): any {
  if (!handles.has(path)) {
    const now = () => disk.get(path)!.handle as any;
    handles.set(path, {
      kind: "directory", name: path.split("/").at(-1), path, isSameEntry: async (o: any) => o.path === path,
      entries: () => now().entries(), getDirectoryHandle: (n: string) => now().getDirectoryHandle(n), getFileHandle: (n: string) => now().getFileHandle(n),
    });
  }
  return handles.get(path);
}
const make = (path: string, notes: string[]) => disk.set(path, new FakeFolder(Object.fromEntries(notes.map((p) => [p, "x"]))));
const move = (from: string, to: string) => (disk.set(to, disk.get(from)!), disk.delete(from));

type Way = "handles" | "lists";
const source = (path: string, way: Way): FolderSource =>
  way === "handles"
    ? { kind: "handle", handle: handleFor(path) }
    : fromInput(fileList(Object.fromEntries([...disk.get(path)!.files.keys()].map((p) => [p, "x"])), path.split("/").at(-1)).list);
const open = async (path: string, way: Way = "handles", askWhich?: (maybe: KnownVault[]) => Promise<KnownVault | null>, more: Partial<WorkspaceOptions> = {}) =>
  (await createWorkspace({ folder: source(path, way), known, saveVault: save, askWhich, getModel: () => "m", ...more })).vaultId;
const leftOut = (id: string) => [...excludedIn(getSettings(), id)].sort();
const told = (id: string) => getSettings().carriedOver[id] ?? [];

async function clean() {
  await startDesk();
  globalThis.indexedDB = new IDBFactory();
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
  disk.clear();
  handles.clear();
  known = [];
}
beforeEach(async () => {
  vi.stubGlobal("structuredClone", (v: unknown) => v); // Chrome can save folder handles, but these can't be copied
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} });
  await clean();
});

const PRIVATE = ["Private", "Health", "Money", "Work/Secret", "Journal"];
const notesOf = (n: number, ...folders: string[]) => [...paths(0, n, "Note"), ...folders.map((f) => `${f}/b.md`)];

test("another computer knows the vault again, without having seen the folder before", async () => {
  make("/a/Garden", notesOf(50, "Private"));
  const id = await open("/a/Garden");
  leaveOut(id, ["Private"]);
  make("/b/Garden", notesOf(52, "Private"));
  expect(await open("/b/Garden", "lists")).toBe(id);
  make("/c/Plants", notesOf(50, "Private"));
  expect(await open("/c/Plants", "lists")).toBe(id);
  expect(leftOut(id)).toEqual(["Private"]);
  expect(told(id)).toEqual([]);
  // what is left out isn't in what the server gets
  await open("/a/Garden");
  expect(known).toHaveLength(1);
  expect(known[0]).toMatchObject({ name: "Garden", notes: 50, sample: sampleOf(notesOf(50)) });
});

test("when it isn't certain the person is asked, and everything left out anywhere is left out until there is an answer", async () => {
  make("/Garden", notesOf(5, "Private"));
  make("/Work", [...paths(0, 50, "Work"), "Clients/a.md"]);
  const garden = await open("/Garden");
  const work = await open("/Work");
  leaveOut(garden, ["Private", "Later"]);
  leaveOut(work, ["Clients"]);
  make("/x/Garden", notesOf(5, "Private"));

  const ask = vi.fn(async (maybe: KnownVault[]) => maybe[0]);
  expect(await open("/x/Garden", "lists", ask)).toBe(garden);
  expect(ask.mock.calls[0][0].map((v) => v.id)).toEqual([garden]);
  // the person says it is another one, and what it may have in common with the first stays out
  const other = await open("/x/Garden", "lists", async () => null);
  expect([garden, work]).not.toContain(other);
  expect(leftOut(other)).toEqual(["Later", "Private"]);
  known = known.filter((v) => v.id !== other);
  // nobody to ask
  const unsure = await open("/x/Garden", "lists");
  expect(leftOut(unsure)).toEqual(["Clients", "Later", "Private"]);
  expect(told(unsure).sort()).toEqual(["Clients", "Later", "Private"]);
});

test("a new vault doesn't get a folder that another one leaves out, if it has one of that name", async () => {
  make("/Home", [...paths(0, 50, "Home"), "Journal/a.md", "Health/a.md"]);
  leaveOut(await open("/Home"), ["Journal", "Health"]);
  make("/Work", [...paths(0, 50, "Work"), "Journal/b.md"]);
  const work = await open("/Work", "lists");
  expect(leftOut(work)).toEqual(["Journal"]);
  expect(told(work)).toEqual(["Journal"]);
});

test("which folders to leave out of a new vault is asked once, before it is saved or anything in it is read", async () => {
  make("/Garden", notesOf(50, "Private", "Health"));
  vi.mocked(createEngine).mockClear();
  const askLeftOut = vi.fn(async () => {
    expect(known).toEqual([]);
    expect(createEngine).not.toHaveBeenCalled();
    return ["Private"];
  });
  const id = await open("/Garden", "handles", undefined, { askLeftOut });
  expect(leftOut(id)).toEqual(["Private"]);
  // from then on it is known, in this browser and in others
  expect(await open("/Garden", "handles", undefined, { askLeftOut })).toBe(id);
  expect(await open("/Garden", "lists", undefined, { askLeftOut })).toBe(id);
  expect(askLeftOut).toHaveBeenCalledOnce();
  // set-up has asked already
  make("/Work", paths(0, 50, "Work"));
  await open("/Work", "handles", undefined, { askLeftOut, leftOut: [] });
  expect(askLeftOut).toHaveBeenCalledOnce();
});

test("changing one's mind about a new vault leaves nothing behind", async () => {
  make("/Home", [...paths(0, 50, "Home"), "Journal/a.md"]);
  leaveOut(await open("/Home"), ["Journal"]);
  make("/Garden", notesOf(50, "Journal"));
  const before = [known, JSON.stringify(getSettings())];
  await expect(open("/Garden", "handles", undefined, { askLeftOut: () => Promise.reject(new Error("made up")) })).rejects.toThrow("made up");
  expect([known, JSON.stringify(getSettings())]).toEqual(before);
});

test("what is ticked for a new vault counts, but a folder that isn't here yet couldn't be ticked and stays out", async () => {
  make("/Garden", notesOf(5, "Private", "Health"));
  leaveOut(await open("/Garden"), ["Private", "Health", "Later"]);
  make("/x/Garden", notesOf(5, "Private", "Health"));
  const other = await open("/x/Garden", "lists", async () => null, { askLeftOut: async () => ["Private"] });
  expect(leftOut(other)).toEqual(["Later", "Private"]);
});

test("a folder that somebody else opened in this browser is asked about like a new one", async () => {
  make("/Garden", notesOf(50, "Private"));
  await keepFolder("a vault of somebody else", handleFor("/Garden"));
  const askLeftOut = vi.fn(async () => ["Private"]);
  expect(leftOut(await open("/Garden", "handles", undefined, { askLeftOut }))).toEqual(["Private"]);
  expect(askLeftOut).toHaveBeenCalledOnce();
});

test("a vault that is surely another one isn't changed by what the others leave out later", async () => {
  make("/Home", [...paths(0, 50, "Home"), "Journal/a.md"]);
  make("/Work", [...paths(0, 50, "Work"), "Journal/b.md"]);
  const home = await open("/Home");
  const work = await open("/Work");
  leaveOut(home, ["Journal"]);
  for (const way of ["handles", "lists"] as const) expect(await open("/Work", way)).toBe(work);
  expect(leftOut(work)).toEqual([]);
});

test("a copy follows what the other copy leaves out, once, and a folder taken back stays that way until it is left out anew", async () => {
  make("/Home", notesOf(50, "Journal"));
  make("/Work", [...notesOf(30, "Journal"), ...paths(0, 60, "Work")]);
  const home = await open("/Home");
  const work = await open("/Work");
  expect(work).not.toBe(home);
  leaveOut(home, ["Journal"]);
  await open("/Work");
  expect(told(work)).toEqual(["Journal"]);
  leaveOut(work, []);
  for (let day = 0; day < 3; day++) {
    await open("/Home");
    await open("/Work");
    expect(leftOut(work)).toEqual([]);
  }
  expect(leftOut(home)).toEqual(["Journal"]);
  leaveOut(home, []);
  leaveOut(home, ["Journal"]);
  await open("/Work");
  expect(leftOut(work)).toEqual(["Journal"]);
});

test("a vault that takes over the place of another one is known by its notes", async () => {
  make("/Diary", [...paths(0, 50, "Old"), "Private/a.md"]);
  make("/Diary new", [...paths(0, 50, "New"), "Private/a.md"]);
  const diary = await open("/Diary");
  const fresh = await open("/Diary new");
  leaveOut(fresh, ["Private"]);
  move("/Diary", "/Diary old");
  move("/Diary new", "/Diary");
  expect(await open("/Diary", "handles", async (maybe) => maybe[0])).toBe(fresh);
  // without an answer it is nobody's, and nothing is sent
  await keepFolder(diary, handleFor("/Diary"));
  expect(leftOut(await open("/Diary"))).toEqual(["Private"]);
});

test("a folder that can't be read is still the vault it was, and keeps what is known about it", async () => {
  make("/Garden", notesOf(50, "Private"));
  const id = await open("/Garden");
  const before = known[0];
  disk.get("/Garden")!.revoked = true;
  expect(await open("/Garden")).toBe(id);
  expect(known[0]).toMatchObject({ notes: before.notes, sample: before.sample });
});

describe.each(["handles", "lists"] as const)("with %s", (way) => {
  test.each([4, 40])("whatever happens to its name, a vault of %i notes never loses a left-out folder", async (size) => {
    let seed = 3;
    const random = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    for (let round = 0; round < 25; round++) {
      await clean();
      make("/V0", notesOf(size, ...PRIVATE));
      make("/Other", [...paths(0, size, "Else"), ...PRIVATE.map((f) => `${f}/c.md`)]);
      const steps: string[] = [];
      let path = "/V0";
      let expected: string[] = [];
      for (let i = 0; i < 14; i++) {
        const what = random(6);
        if (what < 2) {
          const to = `/V${random(4)}`;
          if (to === path) continue;
          move(path, to);
          path = to;
        } else if (what === 2) await forgetFolders();
        else if (what === 3) await open("/Other", way);
        else {
          const id = await open(path, way);
          expect(leftOut(id), steps.join(", ")).toEqual(expect.arrayContaining(expected));
          if (what === 4) leaveOut(id, [...new Set([...leftOut(id), PRIVATE[random(PRIVATE.length)]])]);
          expected = leftOut(id);
        }
        steps.push([`rename to ${path}`, `rename to ${path}`, "another computer", "open the other", "leave one out", "open"][what]);
      }
    }
  });
});

// ---- without notes, and the folder again -------------------------------------------

test("without a folder everything answers, and nothing is saved about it", async () => {
  const ws = await createWorkspace({ folder: null, known, saveVault: save, getModel: () => "m" });
  expect(ws).toMatchObject({ vaultId: NO_VAULT, folder: null });
  expect(hasNotes(ws.engine)).toBe(false);
  expect(await ws.files.list()).toEqual([]);
  expect(await ws.files.find("a.png")).toBeNull();
  await expect(ws.files.open("a.png")).rejects.toThrow(/notes aren't open here/);
  expect(known).toEqual([]);
});

test("choosing the folder again takes its place, unless it is clearly another vault", async () => {
  make("/Garden", [...notesOf(50), "a.png"]);
  const ws = await createWorkspace({ folder: source("/Garden", "lists"), known, saveVault: save, getModel: () => "m" });
  expect(hasNotes(ws.engine)).toBe(true);
  expect(await ws.files.list()).toEqual([{ path: "a.png", kind: "picture" }]);
  make("/Garden", [...notesOf(55), "b.png"]);
  const next = source("/Garden", "lists");
  await ws.engine.setFolder(next);
  expect(ws.folder).toBe(next);
  expect(await ws.files.list()).toEqual([{ path: "b.png", kind: "picture" }]);
  make("/Work", paths(0, 50, "Work"));
  await expect(ws.engine.setFolder(source("/Work", "lists"))).rejects.toThrow(/"Work" doesn't look like the vault "Garden"/);
  expect(ws.folder).toBe(next);
});

// ---- the folder that Chrome keeps ----------------------------------------------------

test("the last folder is kept, one for each vault and one vault for each folder", async () => {
  const mine = [{ id: "a" }, { id: "b" }];
  expect(await lastFolder(mine)).toBeNull();
  await keepFolder("a", handleFor("/A"));
  await keepFolder("b", handleFor("/B"));
  expect(await lastFolder(mine)).toMatchObject({ vaultId: "b", handle: handleFor("/B") });
  expect(await lastFolder([{ id: "a" }])).toMatchObject({ vaultId: "a", handle: handleFor("/A") }); // the other one is somebody else's
  expect(await lastFolder([{ id: "c" }])).toBeNull();
  expect(await vaultIn(handleFor("/A"))).toBe("a");
  expect(await vaultIn(handleFor("/C"))).toBeNull();
  await keepFolder("a", handleFor("/C")); // moved
  await keepFolder("c", handleFor("/B")); // another vault stands there now
  expect((await keptFolders()).map((k) => [k.vaultId, (k.handle as any).path])).toEqual([["c", "/B"], ["a", "/C"]]);
  await forgetFolders();
  expect(await lastFolder([...mine, { id: "c" }])).toBeNull();
});

test("permission is only ever asked for reading, and only when told to", async () => {
  const asked: any[] = [];
  const handle = { queryPermission: async (o: any) => (asked.push(["query", o.mode]), "prompt"), requestPermission: async (o: any) => (asked.push(["request", o.mode]), "granted") } as any;
  expect(await ensureReadPermission(handle)).toBe(false);
  expect(await ensureReadPermission(handle, { prompt: true })).toBe(true);
  expect(asked).toEqual([["query", "read"], ["query", "read"], ["request", "read"]]);
});
