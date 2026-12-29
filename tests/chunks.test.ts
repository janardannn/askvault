import { beforeAll, beforeEach, expect, test } from "vitest";
import { CHUNK, cut, dropChunks, keepChunks, openChunks, type ChunkStore } from "@/lib/chunks";
import { makeLock } from "@/lib/lock";
import { ServerProblem } from "@/lib/remote";

let key: CryptoKey;
let there: Map<string, string>;
let store: ChunkStore;
let folder: Map<string, { text: string | null; modified: number }>;
let reads: string[];
beforeAll(async () => void ({ key } = await makeLock("a made up passphrase", 100_000)));
beforeEach(() => {
  there = new Map();
  store = {
    get: async (id) => there.get(id) ?? null,
    save: async (id, sealed) => void there.set(id, sealed),
    remove: async (id) => void there.delete(id),
    ids: async () => [...there.keys()],
  };
  folder = new Map(Array.from({ length: 130 }, (_, i) => [`${i % 2 ? "Journal" : "Work"}/Note ${i}.md`, { text: `# Note ${i}\n\nMarlin ${i}`, modified: i + 1 }]));
  reads = [];
});
const keep = (over: Partial<Parameters<typeof keepChunks>[0]> = {}) =>
  keepChunks({
    store, key, vaultId: "v1", label: "Fjord", now: () => 1_000,
    notes: [...folder].map(([path, n]) => ({ path, modified: n.modified, size: n.text?.length ?? 0 })),
    read: async (path) => (reads.push(path), folder.get(path)!.text),
    ...over,
  });
const open = (leftOut = (_: string) => false, k = key) => openChunks({ store, key: k, vaultId: "v1", leftOut });
const texts = async (found: Awaited<ReturnType<typeof open>>) => Object.fromEntries(await Promise.all(found!.files.map(async (f) => [f.path, await f.file.text()] as const)));

test("a note is the same after it was cut and put together, wherever it is cut", () => {
  const long = "Wind. ".repeat(3_000) + "\n\n" + "🛥️".repeat(4_000) + "x".repeat(9_000);
  const pieces = cut(long);
  expect(pieces.join("")).toBe(long);
  expect(Math.max(...pieces.map((p) => p.length))).toBeLessThanOrEqual(CHUNK);
  expect(pieces.every((p) => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(p))).toBe(true);
  expect(cut("")).toEqual([""]);
});

test("every note comes back, and nothing readable is in the database", async () => {
  expect(await keep()).toEqual({ written: 130, notes: 130, tooLarge: [], at: 1_000 });
  const found = await open();
  expect(found).toMatchObject({ label: "Fjord", at: 1_000, missing: 0 });
  expect(Object.keys(await texts(found))).toHaveLength(130);
  expect((await texts(found))["Work/Note 4.md"]).toBe("# Note 4\n\nMarlin 4");
  expect(found!.files.find((f) => f.path === "Work/Note 4.md")!.file.lastModified).toBe(5);
  const saved = JSON.stringify([...there]);
  for (const word of ["Marlin", "Journal", "Fjord", "Note 4"]) expect(saved).not.toContain(word);
});

test("only packs with something new are written again, and the old ones go", async () => {
  await keep();
  const before = new Map(there);
  reads = [];
  await keep();
  expect(reads).toEqual([]);
  folder.set("Work/Note 0.md", { text: "Now about herring", modified: 999 });
  await keep();
  expect(reads.length).toBeLessThanOrEqual(60);
  expect(there.size).toBe(before.size);
  expect([...before.keys()].filter((id) => !there.has(id))).toHaveLength(1);
  expect((await texts(await open()))["Work/Note 0.md"]).toBe("Now about herring");
});

test("a note that was deleted or left out is gone from the database", async () => {
  await keep();
  for (const path of [...folder.keys()]) if (path.startsWith("Journal/")) folder.delete(path);
  await keep();
  expect(Object.keys(await texts(await open())).some((p) => p.startsWith("Journal/"))).toBe(false);
  expect((await open())!.files).toHaveLength(65);
});

test("a folder that is left out since isn't opened, also before the chunks are written again", async () => {
  await keep();
  const found = await open((p) => p.startsWith("Journal/"));
  expect(found!.files).toHaveLength(65);
  expect(found!.missing).toBe(0);
});

test("a note that can't be read right now stays as it was, and is tried again", async () => {
  await keep();
  folder.set("Work/Note 0.md", { text: null, modified: 500 });
  await keep();
  expect((await texts(await open()))["Work/Note 0.md"]).toBe("# Note 0\n\nMarlin 0");
  folder.set("Work/Note 0.md", { text: "Readable again", modified: 500 });
  await keep();
  expect((await texts(await open()))["Work/Note 0.md"]).toBe("Readable again");
});

test("stopping halfway leaves what was saved before as it was", async () => {
  await keep();
  const all = await texts(await open());
  for (const [path, n] of folder) folder.set(path, { text: "new", modified: n.modified + 1000 });
  const stop = new AbortController();
  await expect(keep({ signal: stop.signal, onStep: (done) => done === 100 && stop.abort() })).rejects.toThrow();
  expect(await texts(await open())).toEqual(all);
  // what the try left over goes with the next one
  await keep();
  expect(there.size).toBe(1 + 3);
  expect((await open())!.missing).toBe(0);
});

test("a note that is too large even alone is named, and all others are saved", async () => {
  const save = store.save;
  store.save = async (id, sealed) => {
    if (sealed.length > 200_000) throw new ServerProblem("too-large", "This is too large to send.", 413);
    await save(id, sealed);
  };
  // text that hardly packs, among the others and right after one that is empty
  const noise = Array.from({ length: 40 }, () => Buffer.from(crypto.getRandomValues(new Uint8Array(12_000))).toString("base64")).join("\n");
  folder = new Map([["Empty.md", { text: "", modified: 1 }], ["Pictures.md", { text: noise, modified: 1 }], ...folder]);
  expect(await keep()).toMatchObject({ written: 131, notes: 131, tooLarge: ["Pictures.md"] });
  const packs = there.size;
  expect((await open())!).toMatchObject({ missing: 0 });
  expect((await open())!.files).toHaveLength(131);
  // nothing piles up, however often it is tried
  await keep();
  expect(there.size).toBe(packs);
  // and once it is smaller it is in there as well
  folder.set("Pictures.md", { text: "Without them", modified: 2 });
  expect(await keep()).toMatchObject({ notes: 132, tooLarge: [] });
});

test("tries that fail halfway don't pile up", async () => {
  const save = store.save;
  let calls = 0;
  store.save = async (id, sealed) => {
    if (++calls % 3 === 0) throw new ServerProblem("offline", "Made up.");
    await save(id, sealed);
  };
  for (let i = 0; i < 4; i++) await expect(keep()).rejects.toThrow("Made up.");
  expect(there.size).toBeLessThanOrEqual(2);
  store.save = save;
  await keep();
  expect(there.size).toBe(1 + 3);
});

test("a pack that went missing is written again", async () => {
  await keep();
  there.delete([...there.keys()].find((k) => !k.endsWith(".list"))!);
  expect((await open())!.missing).toBe(60);
  await keep();
  expect((await open())!.missing).toBe(0);
});

test("a damaged pack is counted, and the rest still opens", async () => {
  await keep();
  const [id] = [...there.keys()].filter((k) => !k.endsWith(".list"));
  there.set(id, "AAAA");
  const found = await open();
  expect(found!.missing).toBeGreaterThan(0);
  expect(found!.files.length + found!.missing).toBe(130);
});

test("another passphrase opens nothing, and starting over replaces it all", async () => {
  await keep();
  const other = (await makeLock("something else here", 100_000)).key;
  await expect(open(undefined, other)).rejects.toThrow();
  await dropChunks(store, "v2");
  expect(there.size).toBeGreaterThan(0);
  await dropChunks(store, "v1");
  expect(there.size).toBe(0);
  expect(await open(undefined, other)).toBeNull();
});
