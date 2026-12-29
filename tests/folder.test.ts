/** Folders that come as a list of files: they have to behave like Chrome's own handles. */

import { afterEach, expect, test, vi } from "vitest";
import { asHandle, canKeepFolder, fromDrop, fromInput, isChosen, type FolderSource } from "@/lib/folder";
import { createVaultFiles } from "@/lib/vault-files";
import { walkNotes } from "@/lib/vault-browser";
import { dropped, fileList } from "./chosen-folder";
import { engineFor, engineOn } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";
import { student } from "./made-up-vaults";

/* eslint-disable @typescript-eslint/no-explicit-any */
afterEach(() => void vi.unstubAllGlobals());

const FILES = {
  "a.md": "alpha", "Work/Plan.MD": "beta", "Work/Clients/x.md": "gamma", "Work/pic.PNG": "png", "Work/form.pdf": "pdf",
  "board.canvas": "{}", "clip.mp4": "x", ".obsidian/app.json": "{}", ".obsidian/icon.png": "x", ".git/HEAD": "x", ".trash/old.md": "old",
  "Work/.hidden/y.md": "secret", "node_modules/z.md": "z", ".DS_Store": "x",
};
const WANTED = ["Work/Clients/x.md", "Work/Plan.MD", "Work/form.pdf", "Work/pic.PNG", "a.md"];
const pathsIn = (source: FolderSource | null) => (source?.kind === "files" ? source.files.map((f) => f.path).sort() : null);

test("an upload field gives the paths below the folder, and only files askvault can use", () => {
  const source = fromInput(fileList(FILES, "Garden").list);
  expect(source).toMatchObject({ kind: "files", name: "Garden" });
  expect(pathsIn(source)).toEqual(WANTED);
});

test("a dropped folder gives the same, however many files a folder has, and never looks into hidden ones", async () => {
  const { items, opened } = dropped(FILES, "Garden");
  const source = await fromDrop(items);
  expect(source).toMatchObject({ kind: "files", name: "Garden" });
  expect(pathsIn(source)).toEqual(WANTED);
  expect(opened.sort()).toEqual(["Garden/", "Garden/Work/", "Garden/Work/Clients/"]);

  const many = Object.fromEntries(Array.from({ length: 350 }, (_, i) => [`N/${i}.md`, `note ${i}`]));
  expect(pathsIn(await fromDrop(dropped(many).items))).toHaveLength(350);
});

test("Chrome's own handle is used for a dropped folder when there is one, and a dropped file is no folder", async () => {
  const { handle } = new FakeFolder(FILES);
  const item = (h: object, isDirectory: boolean) => ({ kind: "file", getAsFileSystemHandle: async () => h, webkitGetAsEntry: () => ({ isDirectory, isFile: !isDirectory, name: "x" }) });
  expect(await fromDrop([item({ kind: "file" }, false), item(handle, true)] as any)).toEqual({ kind: "handle", handle });
  expect(await fromDrop([item({ kind: "file" }, false)] as any)).toBeNull();
  expect(await fromDrop([{ kind: "string", webkitGetAsEntry: () => null }] as any)).toBeNull();
});

test("a dropped folder that can't be read to the end isn't taken as a smaller one", async () => {
  const top = { isDirectory: true, isFile: false, name: "Vault", createReader: () => ({ readEntries: (_: unknown, no: (e: Error) => void) => no(new Error("The disk is gone")) }) };
  await expect(fromDrop([{ kind: "file", webkitGetAsEntry: () => top }] as any)).rejects.toThrow("The disk is gone");
});

test("only browsers with a folder picker can keep a folder", () => {
  expect(canKeepFolder()).toBe(false);
  vi.stubGlobal("showDirectoryPicker", () => {});
  expect(canKeepFolder()).toBe(true);
});

const rootOf = (files: Record<string, string>) => asHandle(fromInput(fileList(files).list));

test("a real handle stays what it is", () => {
  const { handle } = new FakeFolder(FILES);
  expect(asHandle({ kind: "handle", handle })).toBe(handle);
  expect(isChosen(handle)).toBe(false);
  expect(isChosen(rootOf(FILES))).toBe(true);
});

test("folders and files are found by name, and errors have the names Chrome gives them", async () => {
  const root = rootOf(FILES);
  expect(root).toMatchObject({ kind: "directory", name: "Vault" });
  const names = async (dir: any) => {
    const found = [];
    for await (const [name, handle] of dir.entries()) found.push(`${handle.kind} ${name} ${handle.name === name}`);
    return found.sort();
  };
  expect(await names(root)).toEqual(["directory Work true", "file a.md true"]);
  const work = await root.getDirectoryHandle("Work");
  expect(await names(work)).toEqual(["directory Clients true", "file Plan.MD true", "file form.pdf true", "file pic.PNG true"]);
  const file = await (await work.getFileHandle("Plan.MD")).getFile();
  expect([file.name, await file.text(), file.lastModified]).toEqual(["Plan.MD", "beta", 1_700_000_000_000]);
  expect(await root.isSameEntry(await rootOf(FILES))).toBe(false);
  expect(await work.isSameEntry(await root.getDirectoryHandle("Work"))).toBe(true);

  const refused = async (work: Promise<unknown>) => work.then(() => "nothing", (err) => err.name);
  expect(await refused(root.getDirectoryHandle("Home"))).toBe("NotFoundError");
  expect(await refused(root.getFileHandle("b.md"))).toBe("NotFoundError");
  expect(await refused(root.getDirectoryHandle("a.md"))).toBe("TypeMismatchError");
  expect(await refused(root.getFileHandle("Work"))).toBe("TypeMismatchError");
  for (const name of ["", ".", "..", "Work/Plan.MD"]) expect(await refused(root.getFileHandle(name))).toBe("TypeError");
});

test("nothing can be written, made or deleted", async () => {
  const root = rootOf(FILES);
  const write = "NoModificationAllowedError";
  await expect(root.getFileHandle("new.md", { create: true })).rejects.toMatchObject({ name: write });
  await expect(root.getDirectoryHandle("New", { create: true })).rejects.toMatchObject({ name: write });
  await expect(root.removeEntry("a.md")).rejects.toMatchObject({ name: write });
  await expect((await root.getFileHandle("a.md", { create: true })).createWritable()).rejects.toMatchObject({ name: write });
});

test("walking finds the same notes as in Chrome", async () => {
  const paths = async (root: FileSystemDirectoryHandle, excluded: string[] = []) => (await walkNotes(root, excluded)).map((n) => n.path).sort();
  const real = new FakeFolder(FILES).handle;
  expect(await paths(rootOf(FILES))).toEqual(await paths(real));
  expect(await paths(rootOf(FILES))).toEqual(["Work/Clients/x.md", "Work/Plan.MD", "a.md"]);
  expect(await paths(rootOf(FILES), ["work/clients"])).toEqual(["Work/Plan.MD", "a.md"]);
});

test("the index is the same from both, for a whole made-up vault", async () => {
  const { engine: real } = await engineFor(student());
  const { engine: chosen } = await engineOn(rootOf(student()));
  const say = async (e: typeof real) => ({
    notes: await e.listNotes({ sort: "path", limit: 100 }), facets: await e.facets(), status: { ...(await e.status()), updatedAt: 0 },
    hits: await e.search("harbour launch plan", { limit: 20 }), exact: await e.findExact("the"),
  });
  expect((await real.status()).notes).toBeGreaterThan(20);
  expect(await say(chosen)).toEqual(await say(real));
});

test("pictures and PDFs are the same from both, and one that changed says what to do", async () => {
  const { list, disk } = fileList(FILES);
  const files = createVaultFiles(asHandle(fromInput(list)), () => []);
  expect(await files.list()).toEqual(await createVaultFiles(new FakeFolder(FILES).handle, () => []).list());
  expect(await (await files.open("Work/pic.PNG")).text()).toBe("png");
  disk.get("Work/pic.PNG")!.state.gone = "NotReadableError";
  await expect(files.open("Work/pic.PNG")).rejects.toThrow(/pic\.PNG" has changed since you chose the folder.*Choose the folder again/);
});

test("a note that changed after the folder was chosen is read from the index, which says from when it is", async () => {
  const { list, disk } = fileList({ "Work/Plan.md": "# Plan\nfirst version\n\n## Later\nthe end", "b.md": "beta" });
  const { engine, seen } = await engineOn(asHandle(fromInput(list)));
  expect(await engine.readNote("Work/Plan.md")).not.toHaveProperty("outdated");
  expect(await engine.status()).not.toHaveProperty("changed");

  disk.get("Work/Plan.md")!.state.gone = "NotReadableError";
  const page = await engine.readNote("work/plan.md", { heading: "Later" });
  expect(page).toMatchObject({ path: "Work/Plan.md", content: "## Later\nthe end", modifiedAt: new Date(1_700_000_000_000).toISOString() });
  expect(page.outdated).toMatch(/^This note has changed since the folder was chosen\. This is its text from \d+ November 2023.*Choose the folder again to pick up changes\.$/);
  expect(seen.at(-1)).toMatchObject({ state: "idle", notes: 2, changed: ["Work/Plan.md"], failed: [] });
  // looking for changes doesn't lose what is in the index
  expect(await engine.sync()).toMatchObject({ notes: 2, changed: ["Work/Plan.md"] });
  expect((await engine.search("version"))[0].path).toBe("Work/Plan.md");

  const again = fileList({ "Work/Plan.md": "# Plan\nsecond version, longer", "b.md": "beta" }).list;
  expect(await engine.setFolder(fromInput(again))).not.toHaveProperty("changed");
  const fresh = await engine.readNote("Work/Plan.md");
  expect(fresh.content).toContain("second version");
  expect(fresh).not.toHaveProperty("outdated");
});

test("a note that changed before it was ever read is named, and the others are there", async () => {
  const { list, disk } = fileList({ "a.md": "alpha", "b.md": "beta" });
  disk.get("a.md")!.state.gone = "NotFoundError";
  const { engine } = await engineOn(asHandle(fromInput(list)));
  expect(await engine.status()).toMatchObject({ state: "idle", notes: 1, failed: ["a.md"], changed: ["a.md"] });
  await expect(engine.readNote("a.md")).rejects.toThrow(/has changed since the folder was chosen.*Choose the folder again to pick up changes/);
  await expect(engine.readNote("c.md")).rejects.toThrow(/There is no note at "c.md"/);
});

test("a folder left out stays out, also of a list of files", async () => {
  const { list, disk } = fileList({ "a.md": "alpha", "Private/b.md": "secret alpha" });
  const { engine } = await engineOn(asHandle(fromInput(list)), { excluded: ["Private"], embedding: null });
  expect(await engine.status()).toMatchObject({ notes: 1 });
  expect(disk.get("Private/b.md")!.state.reads).toBe(0);
  await expect(engine.readNote("Private/b.md")).rejects.toThrow(/left out/);
});

test("in Firefox, a note that was edited is picked up without choosing the folder again, under its old date", async () => {
  const { list, disk } = fileList({ "a.md": "alpha", "b.md": "beta", "Private/c.md": "gamma" });
  const { engine, seen } = await engineOn(asHandle(fromInput(list)), { excluded: ["Private"], embedding: null });
  const before = (await engine.readNote("a.md")).modifiedAt;
  expect(before).toBe(new Date(1_700_000_000_000).toISOString());
  await engine.sync();
  const quiet = seen.length;
  await engine.sync();
  expect(seen.slice(quiet).every((s) => s.state === "idle")).toBe(true); // nothing changed, so nothing is shown

  disk.get("a.md")!.state.now = "alpha, and now a lighthouse";
  await engine.sync();
  expect((await engine.search("lighthouse"))[0].path).toBe("a.md");
  expect(await engine.status()).toMatchObject({ state: "idle", notes: 2 });
  expect(await engine.status()).not.toHaveProperty("changed");
  const { notes } = await engine.listNotes({ sort: "modified" });
  expect(notes[0].path).toBe("a.md"); // the latest, though its file still has the old date
  expect(disk.get("Private/c.md")!.state.reads).toBe(0);

  disk.get("b.md")!.state.gone = "AbortError"; // deleted, or renamed
  expect(await engine.sync()).toMatchObject({ notes: 2, changed: ["b.md"] });
  expect((await engine.search("beta"))[0].path).toBe("b.md"); // until the folder is chosen again
  expect(await engine.setFolder(fromInput(fileList({ "a.md": "alpha, and now a lighthouse", "B2.md": "beta" }).list))).toMatchObject({ notes: 2 });
  expect(await engine.status()).not.toHaveProperty("changed");
  expect((await engine.search("beta"))[0].path).toBe("B2.md");
});

test("an edit from before the first look is picked up as well, when the index is from an earlier visit", async () => {
  const { list, disk } = fileList({ "a.md": "alpha" });
  const root = asHandle(fromInput(list));
  const { engine } = await engineOn(root);
  disk.get("a.md")!.state.now = "a lighthouse";
  await engine.sync();
  expect((await engine.search("lighthouse")).map((h) => h.path)).toEqual(["a.md"]);
  await engine.sync();
  expect((await engine.readNote("a.md")).content).toBe("a lighthouse");
});
