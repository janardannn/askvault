import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createVaultFiles } from "@/lib/vault-files";
import { FakeFolder } from "./fake-vault";

/* eslint-disable @typescript-eslint/no-explicit-any */
let excluded: string[] = [];
beforeEach(() => void (excluded = []));
afterEach(() => void vi.useRealTimers());

const vaultOf = (...paths: string[]) => new FakeFolder(Object.fromEntries(paths.map((p) => [p, `bytes of ${p}`])));
const filesOf = (folder: FakeFolder) => createVaultFiles(folder.handle, () => excluded);
const pathsOf = async (files: ReturnType<typeof filesOf>) => (await files.list()).map((f) => f.path);

/** Counts how often the top of the vault is walked, and can make folders fail. */
function watched(folder: FakeFolder, closed: string[] = []) {
  let walks = 0;
  const wrap = (handle: any, path: string): any =>
    new Proxy(handle, {
      get(target, key) {
        if (key !== "entries") return typeof target[key] === "function" ? target[key].bind(target) : target[key];
        return async function* () {
          if (!path) walks++;
          if (closed.includes(path)) throw new DOMException("", "NotReadableError");
          for await (const [name, child] of target.entries()) yield [name, child.kind === "directory" ? wrap(child, path ? `${path}/${name}` : name) : child];
        };
      },
    });
  return { files: createVaultFiles(wrap(folder.handle, ""), () => excluded), walks: () => walks };
}

test("lists pictures and PDFs from A to Z, and nothing else", async () => {
  const files = filesOf(vaultOf("b/10.png", "b/2.PNG", "a.pdf", "note.md", "clip.mp4", ".obsidian/icon.png", ".hidden/x.png", "b/._2.png", ".trash/old.pdf", "node_modules/x.svg"));
  expect(await files.list()).toEqual([
    { path: "a.pdf", kind: "pdf" },
    { path: "b/2.PNG", kind: "picture" },
    { path: "b/10.png", kind: "picture" },
  ]);
  expect(await filesOf(vaultOf()).list()).toEqual([]);
});

test("the vault is walked once for everyone, and again after a refresh, a minute, or a change of folders", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const folder = vaultOf("a.png", "Private/b.png");
  const { files, walks } = watched(folder);
  await Promise.all([files.list(), files.find("a.png"), files.open("a.png")]);
  folder.write("new.png", "x");
  expect(await pathsOf(files)).not.toContain("new.png");
  expect(walks()).toBe(1);
  files.refresh();
  expect(await pathsOf(files)).toContain("new.png");
  expect(walks()).toBe(2);
  vi.setSystemTime(Date.now() + 61_000);
  await files.list();
  expect(walks()).toBe(3);
  excluded = ["Private"];
  expect(await pathsOf(files)).toEqual(["a.png", "new.png"]);
  excluded = [];
  expect(await pathsOf(files)).toContain("Private/b.png");
});

test("a left-out folder is never listed, found or opened, in any letter case or spelling", async () => {
  const files = filesOf(vaultOf("Privé/scan.pdf", "Privé/deep/photo.png", "a.png"));
  expect(await pathsOf(files)).toHaveLength(3);
  // left out only after the walk, and typed another way
  excluded = ["PRIVÉ".normalize("NFD")];
  expect(await pathsOf(files)).toEqual(["a.png"]);
  for (const target of ["photo.png", "Privé/scan.pdf", "privé/deep/photo.png", "/Privé/scan.pdf", "../Privé/scan.pdf"]) expect(await files.find(target, "Notes/n.md")).toBeNull();
  await expect(files.open("Privé/scan.pdf")).rejects.toThrow('"Privé/scan.pdf" is in a folder that is left out of askvault.');
  await expect(files.open("privé/deep/photo.png")).rejects.toThrow("left out");
});

test("a folder left out while a file is being looked up stops it", async () => {
  const files = filesOf(vaultOf("Private/a.png"));
  const listing = files.list();
  const finding = files.find("a.png");
  const opening = files.open("Private/a.png");
  excluded = ["private"];
  expect(await listing).toEqual([]);
  expect(await finding).toBeNull();
  await expect(opening).rejects.toThrow(/no file|left out/);
});

test("finds what a note means, the way Obsidian does", async () => {
  const files = filesOf(vaultOf("photo.png", "Trips/photo.png", "Trips/Oslo/photo.png", "Trips/Oslo/img/map.png", "Work/img/map.png", "Work/plan (v2).pdf", "Files/C# notes.png", "Files/100% done.png", "Café.png"));
  const find = async (target: string, from?: string) => (await files.find(target, from))?.path ?? null;
  // from the top of the vault, then next to the note
  expect(await find("photo.png", "Trips/Oslo/day.md")).toBe("photo.png");
  expect(await find("Trips/photo.png")).toBe("Trips/photo.png");
  expect(await find("./photo.png", "Trips/Oslo/day.md")).toBe("Trips/Oslo/photo.png");
  expect(await find("../photo.png", "Trips/Oslo/day.md")).toBe("Trips/photo.png");
  expect(await find("img/map.png", "Work/day.md")).toBe("Work/img/map.png");
  // by name, the closest one
  expect(await find("map.png", "Trips/Oslo/day.md")).toBe("Trips/Oslo/img/map.png");
  expect(await find("map.png", "Work/day.md")).toBe("Work/img/map.png");
  expect(await find("Oslo/photo.png", "Work/day.md")).toBe("Trips/Oslo/photo.png");
  // however it was written
  expect(await find("MAP.PNG", "Work/day.md")).toBe("Work/img/map.png");
  expect(await find("map.png|300", "Work/day.md")).toBe("Work/img/map.png");
  expect(await find("plan (v2).pdf#page=3")).toBe("Work/plan (v2).pdf");
  expect(await find("plan%20(v2).pdf#page=3|400")).toBe("Work/plan (v2).pdf");
  expect(await find("C%23%20notes.png")).toBe("Files/C# notes.png");
  expect(await find("C# notes.png")).toBe("Files/C# notes.png");
  expect(await find("100% done.png")).toBe("Files/100% done.png");
  expect(await find("Café.png".normalize("NFD"))).toBe("Café.png");
});

test("finds nothing for web addresses, notes, missing files and paths out of the vault", async () => {
  const files = filesOf(vaultOf("photo.png", "img/a.png", "note.md"));
  for (const target of ["https://example.com/photo.png", "//example.com/photo.png", "file:///photo.png", "data:image/png;base64,AAAA", "note", "note.md", "", "other.png", "hoto.png", "../photo.png", "../../photo.png", "/a.png", "x/../../photo.png", "wrong/a.png"])
    expect(await files.find(target, "n.md"), target).toBeNull();
});

test("opens only pictures and PDFs inside the vault", async () => {
  const files = filesOf(vaultOf("Trips/photo.png", "note.md"));
  expect(await (await files.open("Trips/photo.png")).text()).toBe("bytes of Trips/photo.png");
  expect(await (await files.open("trips/PHOTO.png")).text()).toBe("bytes of Trips/photo.png");
  for (const path of ["../photo.png", "Trips/../Trips/photo.png", "Trips//photo.png", "./Trips/photo.png", ""]) await expect(files.open(path), path).rejects.toThrow("isn't a path inside your vault");
  await expect(files.open("note.md")).rejects.toThrow('"note.md" isn\'t a picture or a PDF.');
  await expect(files.open("Trips/other.png")).rejects.toThrow('There is no file at "Trips/other.png". It may have been moved or deleted.');
});

test("a file deleted since the last look says so, and the next look is a new one", async () => {
  const folder = vaultOf("a.png", "b.png");
  const files = filesOf(folder);
  await files.list();
  folder.files.delete("a.png");
  await expect(files.open("a.png")).rejects.toThrow('There is no file at "a.png"');
  expect(await pathsOf(files)).toEqual(["b.png"]);
});

test("a folder that can't be read doesn't hide the others, but isn't kept quiet when something is missing", async () => {
  const { files } = watched(vaultOf("a.png", "Locked/b.png", "Open/c.png"), ["Locked"]);
  expect(await pathsOf(files)).toEqual(["a.png", "Open/c.png"]);
  expect((await files.find("c.png"))?.path).toBe("Open/c.png");
  await expect(files.find("b.png")).rejects.toThrow('"b.png" wasn\'t found. It may be in "Locked", which couldn\'t be read. Check that the folder opens on your computer, then try again.');
  await expect(files.open("locked/b.png")).rejects.toThrow('"locked/b.png" can\'t be opened, because the folder "Locked" couldn\'t be read.');
  excluded = ["Locked"];
  expect(await files.find("b.png")).toBeNull();
});

test("losing access is an error, not an empty vault, and is over when access is back", async () => {
  const folder = vaultOf("a.png");
  const files = filesOf(folder);
  folder.revoked = true;
  const lost = "askvault can no longer read this folder. Allow access again, then retry.";
  await expect(files.list()).rejects.toThrow(lost);
  folder.revoked = false;
  expect(await pathsOf(files)).toEqual(["a.png"]);
  folder.revoked = true;
  await expect(files.open("a.png")).rejects.toThrow(lost);
});

test("a vault with 10,000 files stays quick", async () => {
  const files = filesOf(vaultOf(...Array.from({ length: 10_000 }, (_, i) => `Folder ${i % 100}/picture ${i}.png`)));
  await files.list();
  const from = performance.now();
  for (let i = 0; i < 20; i++) expect((await files.find(`picture ${i * 37}.png`, "Folder 1/n.md"))?.path).toContain(`picture ${i * 37}.png`);
  expect(performance.now() - from).toBeLessThan(2000);
});
