/** Putting back the text of notes that a saved chat only names. */
import { expect, test } from "vitest";
import { recalled } from "@/lib/engine/recall";
import { fingerprintOf } from "@/lib/fingerprint";
import { engineFor, OFF } from "./engine-fakes";

const PLAN = "---\ntags: [boats]\n---\n# Plan\n\nWe open in May.\n\n## Costs\n\nThe pier costs 4,000. The crane costs more.\n\n## People\n\nAda paints.\n";
const long = Array.from({ length: 900 }, (_, i) => `word${i}`).join(" ");
const pages = Array.from({ length: 1500 }, (_, i) => `Line ${i} of a very long note.`).join("\n");
const FILES = {
  "Work/Plan.md": PLAN,
  "Work/Windows.md": "First line\r\nSecond line\r\nThird line\r\n",
  "Long line.md": `# Log\n\nshort one\n${long}\nlast one`,
  "Pages.md": pages,
  "Private/Diary.md": "I dreamt of the harbour.",
};
const at = (path: string, text: string, rest: object = {}) => ({ path, was: fingerprintOf(text), ...rest });

test("what each tool found is put back, just as it was", async () => {
  const { engine } = await engineFor(FILES);
  for (const query of ["pier costs", "word7 word450", "Line 700", "Second line"]) {
    const hits = await engine.search(query, { limit: 20 });
    expect(hits.length).toBeGreaterThan(0);
    expect(await engine.recall(hits.map((h) => at(h.path, h.text, { startLine: h.startLine, endLine: h.endLine })))).toEqual(hits.map((h) => h.text));
  }
  for (const text of ["crane", "word3", "word450", "word899", "second", "last one"]) {
    const { hits } = await engine.findExact(text);
    expect(hits.length).toBeGreaterThan(0);
    expect(await engine.recall(hits.map((h) => at(h.path, h.text, { startLine: h.line, endLine: h.line })))).toEqual(hits.map((h) => h.text));
  }
  for (const [path, opts] of [["Work/Plan.md", {}], ["Work/Plan.md", { heading: "Costs" }], ["Pages.md", { page: 2 }], ["Work/Windows.md", {}]] as const) {
    const { content } = await engine.readNote(path, opts);
    expect(await engine.recall([at(path, content, opts)])).toEqual([content]);
  }
});

test("what was linked is put back: a selection, the first pages, and the start of a page", async () => {
  const { engine } = await engineFor(FILES);
  const picked = "pier costs 4,000. The crane";
  const [one, two] = [await engine.readNote("Pages.md"), await engine.readNote("Pages.md", { page: 2 })];
  const places = [
    at("Work/Plan.md", picked, { startLine: 10, endLine: 10 }),
    at("Work/Windows.md", "First line\nSecond line\nThird line\n"),
    at("Work/Windows.md", "line\nThird", { startLine: 2, endLine: 3 }),
    at("Pages.md", one.content + two.content, { page: 2 }),
    at("Pages.md", one.content.slice(0, 700)),
    at("Work/Plan.md", "## Costs\n\nThe pier", { heading: "Plan > Costs" }),
  ];
  expect(await engine.recall(places)).toEqual([picked, "First line\nSecond line\nThird line\n", "line\nThird", one.content + two.content, one.content.slice(0, 700), "## Costs\n\nThe pier"]);
});

test("nothing comes back for a note that changed, moved, was deleted or is left out, and the others still do", async () => {
  const { engine, vault } = await engineFor({ ...FILES, "Old/Name.md": "Same words", "Gone.md": "Was here" });
  const ada = at("Work/Plan.md", "Ada paints.", { startLine: 14, endLine: 14 });
  const places = [
    ada,
    at("Work/Plan.md", "The pier costs 4,000. The crane costs more.", { startLine: 10, endLine: 10 }),
    at("Old/Name.md", "Same words"),
    at("Gone.md", "Was here"),
    at("Private/Diary.md", "I dreamt of the harbour."),
    at("../outside.md", "x"),
    at("Work/Plan.md", "x", { heading: "No such heading" }),
    { ...ada, was: "not a fingerprint" },
    { ...ada, was: "" },
  ];
  expect((await engine.recall(places)).slice(0, 5)).toEqual(["Ada paints.", "The pier costs 4,000. The crane costs more.", "Same words", "Was here", "I dreamt of the harbour."]);
  vault.write("Work/Plan.md", PLAN.replace("4,000", "5,000"));
  vault.write("New/Name.md", "Same words");
  vault.files.delete("Old/Name.md");
  vault.files.delete("Gone.md");
  await engine.configure({ ...OFF, excluded: ["Private"] });
  const expected = ["Ada paints.", null, null, null, null, null, null, null, null];
  expect(await engine.recall(places)).toEqual(expected); // also before the index has heard of it
  await engine.sync();
  expect(await engine.recall(places)).toEqual(expected);
});

test("a folder that is left out while the note is being read stays closed", async () => {
  const { engine } = await engineFor(FILES);
  const asked = engine.recall([at("Private/Diary.md", "I dreamt of the harbour.")]);
  await engine.configure({ ...OFF, excluded: ["Private"] });
  expect(await asked).toEqual([null]);
});

test("a very long line that changed doesn't take long to give up on", () => {
  const line = "word ".repeat(40_000);
  const began = performance.now();
  expect(recalled(line, { path: "a.md", startLine: 1, endLine: 1, was: `2000.${"x".repeat(20)}` })).toBeNull();
  expect(performance.now() - began).toBeLessThan(1500);
});
