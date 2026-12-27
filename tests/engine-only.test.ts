/** The limits "exactly these notes" and "at least one of these", and what can be read in spite of them. */
import { beforeEach, expect, test, vi } from "vitest";
import type { Engine, Filters } from "@/lib/engine/protocol";
import { describeLimits, vaultTools } from "@/lib/engine/tools";
import { engineFor, ON, RERANK, stubEmbeddings, stubRerank } from "./engine-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */
beforeEach(() => vi.unstubAllGlobals());

const note = (date: string, tags: string, text = "launch") => `---\ndate: ${date}\ntags: [${tags}]\n---\n${text}`;
const VAULT = {
  "Work/Plan.md": note("2024-03-01", "plan", "launch [[Diary]] [[Acme]]"),
  "Work/Clients/Acme.md": note("2024-04-01", "client"),
  "Work/Clients/Café.md": note("2025-04-01", "client, vip"),
  "Journal/Diary.md": note("2024-03-02", "me"),
  "Journal/O'Brien \"x\".md": note("2024-03-03", "me"),
  "Private/Diary.md": note("2024-03-04", "me"),
  "Top.md": note("2024-03-05", ""),
};
const ALL = Object.keys(VAULT).sort();
const { engine } = await engineFor(VAULT);
const asEngine = engine as unknown as Engine;

/** The notes every way of looking gives. They all have to agree. */
async function seen(filters: Filters): Promise<string[]> {
  const [search, exact, list] = await Promise.all([engine.search("launch", { filters, limit: 100 }), engine.findExact("launch", filters), engine.listNotes({ ...filters, sort: "path" })]);
  const paths = list.notes.map((n) => n.path);
  expect(list.total).toBe(paths.length);
  expect(search.map((h) => h.path).sort()).toEqual([...paths].sort());
  expect(exact.hits.map((h) => h.path).sort()).toEqual([...paths].sort());
  return paths.sort();
}

test("exactly these notes, and none for an empty list", async () => {
  expect(await seen({ paths: ["Top.md", "Work/Plan.md", "Gone.md"] })).toEqual(["Top.md", "Work/Plan.md"]);
  expect(await seen({ paths: ["work/clients/CAFE\u0301.md", "Journal/O'Brien \"x\".md"] })).toEqual(["Journal/O'Brien \"x\".md", "Work/Clients/Café.md"]);
  expect(await seen({ paths: [] })).toEqual([]);
  expect(await seen({ paths: ["Work", "Work/Plan", "%", ""] })).toEqual([]);
  expect(await seen({ paths: ["Top.md", "Work/Plan.md"], folder: "work" })).toEqual(["Work/Plan.md"]);
  expect(await seen({ paths: undefined })).toEqual(ALL);
});

test("at least one of several, together with everything else", async () => {
  expect(await seen({ oneOf: [{ paths: ["Top.md"] }, { folder: "Work/Clients" }, { tags: ["plan"] }] })).toEqual(["Top.md", "Work/Clients/Acme.md", "Work/Clients/Café.md", "Work/Plan.md"]);
  expect(await seen({ oneOf: [{ folder: "Work", before: "2024" }, { after: "2025" }] })).toEqual(["Work/Clients/Acme.md", "Work/Clients/Café.md", "Work/Plan.md"]);
  expect(await seen({ tags: ["me"], oneOf: [{ folder: "Journal" }, { folder: "Work" }] })).toEqual(["Journal/Diary.md", "Journal/O'Brien \"x\".md"]);
  expect(await seen({ oneOf: [] })).toEqual([]);
  expect(await seen({ oneOf: [{ paths: [] }] })).toEqual([]);
  expect(await seen({ oneOf: [{}, { folder: "Work" }] })).toEqual(ALL);
  // inside one another
  expect(await seen({ after: "2024-03-02", oneOf: [{ folder: "Work", oneOf: [{ tags: ["vip"] }, { paths: ["Top.md", "Work/Plan.md"] }] }, { paths: ["Top.md"] }] })).toEqual(["Top.md", "Work/Clients/Café.md"]);
  await expect(engine.listNotes({ oneOf: [{ after: "soon" }] })).rejects.toThrow(/YYYY-MM-DD/);
});

test("two notes whose names only differ in case are told apart", async () => {
  const { engine } = await engineFor({ "a/Note.md": "launch", "a/note.md": "launch" });
  expect((await engine.listNotes({ paths: ["a/note.md"] })).notes.map((n) => n.path)).toEqual(["a/note.md"]);
  expect((await engine.listNotes({ paths: ["A/NOTE.md"] })).total).toBe(2);
});

test("ten thousand notes can be named at once", async () => {
  const many = Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`n${i}.md`, `launch ${i}`]));
  const { engine } = await engineFor(many);
  // SQLite refuses more than 32,766 separate values
  const paths = Array.from({ length: 50_000 }, (_, i) => `n${i * 2}.md`);
  expect((await engine.listNotes({ paths, limit: 1 })).total).toBe(5000);
  expect((await engine.listNotes({ oneOf: [{ paths }, { paths: ["n1.md"] }], limit: 1 })).total).toBe(5001);
  expect((await engine.findExact("launch 9998", { paths })).notes).toBe(1);
  expect((await engine.search("9998", { filters: { paths } })).map((h) => h.path)).toEqual(["n9998.md"]);
}, 60_000);

test("search by meaning and the second model keep to it as well", async () => {
  stubEmbeddings();
  const sentence = (word: string) => `The ${word} was mentioned.`;
  const { engine } = await engineFor({ "a.md": sentence("car"), "b.md": sentence("vehicle"), "c.md": sentence("garage") }, { ...ON, rerank: RERANK });
  const asked = stubRerank();
  const hits = await engine.search("automobile", { filters: { oneOf: [{ paths: ["a.md"] }, { paths: ["c.md"] }] }, rerank: true });
  expect(hits.map((h) => h.path).sort()).toEqual(["a.md", "c.md"]);
  expect(JSON.stringify(asked)).not.toContain("vehicle");
});

// ---- the assistant's tools ------------------------------------------------------------

const tools = (user: Filters, linked: string[] = []) => vaultTools(asEngine, () => user, 8, () => linked) as any;
const listed = async (user: Filters, asked: object = {}, linked?: string[]) =>
  (await tools(user, linked).list_notes.execute(asked, {})).notes.map((n: any) => n.path).sort();

test("the model can narrow what was linked, and never widen it", async () => {
  const only: Filters = { oneOf: [{ paths: ["Top.md"] }, { folder: "Work" }] };
  expect(await listed(only)).toEqual(["Top.md", "Work/Clients/Acme.md", "Work/Clients/Café.md", "Work/Plan.md"]);
  expect(await listed(only, { folder: "Work/Clients" })).toEqual(["Work/Clients/Acme.md", "Work/Clients/Café.md"]);
  expect(await listed(only, { folder: "Journal" })).toEqual([]);
  expect(await listed(only, { oneOf: [{}], paths: ALL })).toHaveLength(4);
  expect(await listed({ paths: ["Top.md"] }, { paths: ALL })).toEqual(["Top.md"]);
  const { search_notes, find_exact } = tools(only);
  expect((await search_notes.execute({ query: "launch", folder: "Journal" }, {}))).toEqual([]);
  expect((await find_exact.execute({ text: "launch" }, {})).notes).toBe(4);
});

test("a linked note can be read whatever the limits say, and no other", async () => {
  const { read_note, related_notes, list_notes } = tools({ folder: "Work" }, ["Journal/Diary.md"]);
  expect(await read_note.execute({ path: "Journal/Diary.md" }, {})).toMatchObject({ path: "Journal/Diary.md" });
  expect(await read_note.execute({ path: "journal/diary" }, {})).toMatchObject({ path: "Journal/Diary.md" });
  expect((await related_notes.execute({ path: "Journal/Diary.md" }, {})).map((n: any) => n.path)).toContain("Work/Plan.md");
  expect((await related_notes.execute({ path: "Work/Plan.md" }, {})).map((n: any) => n.path)).toContain("Journal/Diary.md");
  await expect(read_note.execute({ path: "Top.md" }, {})).rejects.toThrow(/limited/);
  await expect(related_notes.execute({ path: "Private/Diary.md" }, {})).rejects.toThrow(/limited/);
  // the lists keep to the limits
  expect((await list_notes.execute({}, {})).notes.map((n: any) => n.path)).not.toContain("Journal/Diary.md");

  const nothing = tools({ oneOf: [{ paths: [] }] });
  await expect(nothing.read_note.execute({ path: "Top.md" }, {})).rejects.toThrow(/limited/);
  expect(await tools({}, ["Top.md"]).read_note.execute({ path: "Work/Plan.md" }, {})).toMatchObject({ path: "Work/Plan.md" });
});

test("a linked note in a folder that was left out since stays closed", async () => {
  const { engine } = await engineFor(VAULT);
  await engine.configure({ excluded: ["PRIVATE"], embedding: null });
  for (const user of [{}, { folder: "Work" }, { oneOf: [{ paths: ["Private/Diary.md"] }] }]) {
    const { read_note, related_notes, list_notes } = vaultTools(engine as unknown as Engine, () => user, 8, () => ["Private/Diary.md"]) as any;
    await expect(read_note.execute({ path: "Private/Diary.md" }, {})).rejects.toThrow(/left out/);
    await expect(related_notes.execute({ path: "Private/Diary.md" }, {})).rejects.toThrow();
    expect(JSON.stringify(await list_notes.execute({}, {}))).not.toContain("Private");
  }
});

test("the limits are told in plain words, and a long list is cut short", () => {
  expect(describeLimits({})).toBe("");
  expect(describeLimits({ folder: "Work", oneOf: [{ paths: ["Top.md", "a/b.md"] }, { folder: "Work/Clients", after: "2024-01-01" }, { tags: ["health"] }] })).toBe(
    'in the folder "Work", among what they linked: "Top.md"; "a/b.md"; notes in the folder "Work/Clients", dated 2024-01-01 or later; notes tagged #health',
  );
  expect(describeLimits({ paths: ["Top.md"] })).toBe('among what they linked: "Top.md"');
  expect(describeLimits({ paths: [] })).toBe("among what they linked: no notes");
  expect(describeLimits({ oneOf: [{ paths: [] }] })).toBe("among what they linked: no notes");
  const long = describeLimits({ paths: Array.from({ length: 5000 }, (_, i) => `n${i}.md`) });
  expect(long).toContain("and 4990 more");
  expect(long.length).toBeLessThan(300);
});
