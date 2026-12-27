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

test("only the data-folder code can ask for write access or write files", () => {
  const writers = sources.filter((f) =>
    /\.createWritable\s*\(|mode:\s*["']readwrite/.test(readFileSync(join(root, f), "utf8")),
  );
  expect(writers.filter((f) => !f.startsWith(join("lib", "storage")))).toEqual([]);
});

test("the vault is opened for reading only", () => {
  expect(readFileSync(join(root, "app/page.tsx"), "utf8")).toMatch(/mode: "read"/);
});

test("the fake vault refuses writes, so other tests catch them too", async () => {
  const { handle } = new FakeFolder({ "a/b.md": "x" });
  await expect(handle.getFileHandle("new.md", { create: true })).rejects.toThrow("read-only");
  const note = await (await handle.getDirectoryHandle("a")).getFileHandle("b.md");
  expect(await (await note.getFile()).text()).toBe("x");
  await expect(note.createWritable()).rejects.toThrow("read-only");
});
