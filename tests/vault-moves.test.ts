/** Renaming, moving and swapping vault folders: what was left out has to stay out. */

import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, test, vi } from "vitest";
import { excludedIn, getSettings, leaveOut } from "@/lib/settings";
import { rememberVault } from "@/lib/store";
import { startDesk } from "./fake-server";
import { FakeFolder } from "./fake-vault";

/* eslint-disable @typescript-eslint/no-explicit-any */
// As in Chrome: a handle is only a path, and permission for it may go when Chrome restarts.
const disk = new Map<string, FakeFolder>();
const handles = new Map<string, any>();
const allowed = new Set<string>();
let ignoresCase = false;
const at = (path: string) => disk.get(path) ?? (ignoresCase ? [...disk].find(([p]) => p.toLowerCase() === path.toLowerCase())?.[1] : undefined);

function handleFor(path: string): any {
  const known = handles.get(path);
  if (known) return known;
  const entries = () => {
    const refuse = (name: string) => ({ next: async () => { throw Object.assign(new Error(name), { name }); } });
    if (!allowed.has(path)) return refuse("NotAllowedError");
    const folder = at(path);
    return folder ? (folder.handle as any).entries() : refuse("NotFoundError");
  };
  const handle = { kind: "directory", name: path.split("/").at(-1), path, entries, isSameEntry: async (o: any) => o.path === path };
  handles.set(path, handle);
  return handle;
}
const make = (path: string, ...folders: string[]) =>
  disk.set(path, new FakeFolder(Object.fromEntries(["a.md", ...folders.map((f) => `${f}/b.md`)].map((p) => [p, "x"]))));
const move = (from: string, to: string) => (disk.set(to, disk.get(from)!), disk.delete(from));
const restart = () => allowed.clear();
const open = (path: string) => (allowed.add(path), rememberVault(handleFor(path)));
const leftOut = (id: string) => [...excludedIn(getSettings(), id)].sort();
const told = (id: string) => getSettings().carriedOver[id] ?? [];

async function clean() {
  await startDesk();
  globalThis.indexedDB = new IDBFactory();
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
  disk.clear();
  handles.clear();
  restart();
  ignoresCase = false;
}
beforeEach(async () => {
  vi.stubGlobal("structuredClone", (v: unknown) => v); // Chrome can save folder handles, but these can't be copied
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} });
  await clean();
});

const FOLDERS = ["Private", "Health", "Money", "Work/Secret", "Journal"];

test("whatever happens to its name, a vault never loses a left-out folder", async () => {
  let seed = 3;
  const random = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
  for (let round = 0; round < 60; round++) {
    await clean();
    make("/V0", ...FOLDERS);
    make("/Other", ...FOLDERS);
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
      } else if (what === 2) restart();
      else if (what === 3) await open("/Other");
      else {
        const id = await open(path);
        expect(leftOut(id), steps.join(", ")).toEqual(expect.arrayContaining(expected));
        if (what === 4) leaveOut(id, [...new Set([...leftOut(id), FOLDERS[random(FOLDERS.length)]])]);
        expected = leftOut(id);
      }
      steps.push(["rename to " + path, "rename to " + path, "restart", "open the other", "leave one out", "open"][what]);
    }
  }
});

test("a new name in other capitals, on a disk that takes both for the same", async () => {
  ignoresCase = true;
  make("/notes", "Private");
  leaveOut(await open("/notes"), ["Private"]);
  move("/notes", "/Notes");
  const id = await open("/Notes");
  expect(leftOut(id)).toEqual(["Private"]);
  expect(told(id)).toEqual(["Private"]);
});

test("a vault that takes over the name of another one", async () => {
  make("/Diary", "Private");
  make("/Diary new", "Private");
  const diary = await open("/Diary");
  leaveOut(await open("/Diary new"), ["Private"]);
  expect(leftOut(await open("/Diary"))).toEqual([]); // both are there, so they are two vaults

  move("/Diary", "/Diary old");
  move("/Diary new", "/Diary");
  expect(await open("/Diary")).toBe(diary);
  expect(leftOut(diary)).toEqual(["Private"]);
  expect(told(diary)).toEqual(["Private"]);
});

test("something else stands where the vault was", async () => {
  make("/Garden", "Private");
  leaveOut(await open("/Garden"), ["Private"]);
  move("/Garden", "/Garden 2");
  make("/Garden");
  expect(leftOut(await open("/Garden 2"))).toEqual(["Private"]);
});

test("a folder that comes back later is left out then", async () => {
  make("/A", "Private", "Health");
  const a = await open("/A");
  move("/A", "/B");
  leaveOut(await open("/B"), ["Health"]);
  make("/A", "Private");
  disk.delete("/B");
  expect(leftOut(await open("/A"))).toEqual([]);
  make("/A", "Private", "Health");
  await open("/A");
  expect(leftOut(a)).toEqual(["Health"]);
});

test("a folder taken back on purpose stays that way, until it is left out anew", async () => {
  make("/Home", "Journal");
  make("/Work", "Journal");
  const home = await open("/Home");
  leaveOut(home, ["Journal"]);
  restart();
  const work = await open("/Work");
  expect(told(work)).toEqual(["Journal"]); // Chrome can't say whether this was Home before
  leaveOut(work, []);
  for (let day = 0; day < 3; day++) {
    restart();
    await open("/Home");
    restart();
    await open("/Work");
    expect(leftOut(work)).toEqual([]);
  }
  expect(leftOut(home)).toEqual(["Journal"]);

  leaveOut(home, []);
  leaveOut(home, ["Journal"]);
  restart();
  await open("/Work");
  expect(leftOut(work)).toEqual(["Journal"]);
});

test("taking a folder back isn't undone by the name it went on to", async () => {
  make("/A", "Private", "Health");
  const a = await open("/A");
  leaveOut(a, ["Private"]);
  move("/A", "/B");
  const b = await open("/B");
  expect(leftOut(b)).toEqual(["Private"]);
  move("/B", "/A");
  await open("/A");
  leaveOut(a, []);
  restart();
  await open("/A");
  expect(leftOut(a)).toEqual([]);
});
