import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { FakeFolder } from "./fake-vault";

const root = join(__dirname, "..");
const sources = ["app", "lib"].flatMap((d) =>
  (readdirSync(join(root, d), { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts"))
    .map((f) => join(d, f)),
);

const using = (what: RegExp) => sources.filter((f) => what.test(readFileSync(join(root, f), "utf8")));

test("nothing can ask for write access or write files", () => {
  expect(using(/\.createWritable\s*\(|mode:\s*["']readwrite/)).toEqual([]);
});

test("the browser keeps the link to the folder and the look of the window, and nothing else", () => {
  // the passphrase's key, for people who want this browser to remember it, and what the old version left, which is only read and deleted
  expect(using(/\bindexedDB\b/).sort()).toEqual(["lib/folder-store.ts", "lib/lock-store.ts", "lib/old-data.ts"]);
  // the one cookie says that this computer is shared, before Google is asked
  expect(using(/\b(localStorage|sessionStorage)\.|document\.cookie|\bcaches\./).sort()).toEqual(["lib/account.ts", "lib/old-data.ts", "lib/use-stored.ts"]);
  expect(readFileSync(join(root, "lib/old-data.ts"), "utf8")).not.toMatch(/setItem|"readwrite"|\.put\(|\.add\(/);
  expect(using(/\bkept\b.*from "\.\/use-stored"/)).toEqual(["lib/use-layout.ts"]);
});

test("the vault is opened for reading only", () => {
  expect(readFileSync(join(root, "app/components/gate/ChooseFolder.tsx"), "utf8")).toMatch(/showDirectoryPicker!\(\{ mode: "read"/);
});

test("the fake vault refuses writes, so other tests catch them too", async () => {
  const { handle } = new FakeFolder({ "a/b.md": "x" });
  await expect(handle.getFileHandle("new.md", { create: true })).rejects.toThrow("read-only");
  const note = await (await handle.getDirectoryHandle("a")).getFileHandle("b.md");
  expect(await (await note.getFile()).text()).toBe("x");
  await expect(note.createWritable()).rejects.toThrow("read-only");
});
