import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { estimate, planRun } from "@/lib/analysis/plan";
import { loadModels, notesEngine } from "./analysis-fakes";

beforeEach(async () => {
  await loadModels({ id: "a/cheap", prompt: "0.0000001", completion: "0.0000004" }, { id: "a/free:free" });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const many = (n: number, folder = "Work") =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`${folder}/${String(i).padStart(4, "0")}.md`, `Decision: number ${i}\n`]));

test("filters choose every matching note, however many pages that takes", async () => {
  const { engine } = notesEngine({ ...many(257), "Home/a.md": "x" });
  const plan = await planRun(engine, "What was decided?", { kind: "filters", filters: { folder: "Work" } }, "a/cheap");
  expect(plan.notes).toHaveLength(257);
  expect(new Set(plan.notes.map((n) => n.path)).size).toBe(257);
  expect(plan.notes.every((n) => n.path.startsWith("Work/"))).toBe(true);
});

test("a note the index couldn't read is still planned, so it can be reported", async () => {
  const fake = notesEngine({ "Work/a.md": "x", "Work/locked.md": "y", "Home/locked.md": "z" });
  fake.broken.add("Work/locked.md").add("Home/locked.md");
  const plan = await planRun(fake.engine, "Anything?", { kind: "filters", filters: { folder: "Work" } }, "a/cheap");
  expect(plan.notes.map((n) => n.path).sort()).toEqual(["Work/a.md", "Work/locked.md"]);
});

test("relevant keeps every note the search can find, within the filters", async () => {
  const docker: Record<string, string> = {};
  for (let i = 0; i < 700; i++) docker[`Ops/${i}.md`] = "We moved to Docker.";
  const { engine } = notesEngine({ ...docker, "Home/docker.md": "Docker at home", "Ops/lunch.md": "Soup" });
  const plan = await planRun(engine, "How has my thinking on Docker changed?", { kind: "relevant", filters: { folder: "Ops" } }, "a/cheap");
  expect(plan.notes).toHaveLength(700);
});

test("relevant searches for the subject in a few wordings, not for the words around it", async () => {
  const fake = notesEngine({
    "a.md": "The kettle leaks.", "b.md": "Water pressure is low.", "c.md": "How has every thing about my changed", "d.md": "We moved to C++ in May.",
  });
  const paths = async (question: string) =>
    (await planRun(fake.engine, question, { kind: "relevant" }, "a/cheap")).notes.map((n) => n.path).sort();
  expect(await paths("How has every kettle, and the water pressure, changed?")).toEqual(["a.md", "b.md"]);
  expect(new Set(fake.searches.map((s) => s.query)).size).toBeGreaterThan(2);
  fake.searches.length = 0;
  await paths("What do my notes say about C++?");
  expect(fake.searches[0].query).toBe("C++");
});

test("a question made only of common words is searched as it is", async () => {
  const { engine } = notesEngine({ "a.md": "What have I written about this?", "b.md": "Soup" });
  const plan = await planRun(engine, "What have I written?", { kind: "relevant" }, "a/cheap");
  expect(plan.notes.map((n) => n.path)).toEqual(["a.md"]);
});

test("named notes are used as given, including ones that no longer exist", async () => {
  const { engine } = notesEngine({ "a.md": "x", "b.md": "y" });
  const plan = await planRun(engine, "Q", { kind: "notes", paths: ["b.md", "gone.md", "b.md"] }, "a/cheap");
  expect(plan.notes.map((n) => n.path)).toEqual(["b.md", "gone.md"]);
});

test("token counts come from note sizes, and the cost covers reading and writing", async () => {
  const { engine } = notesEngine({ "a.md": "x".repeat(40_960), "b.md": "y".repeat(4096) });
  const plan = await planRun(engine, "Q", { kind: "filters", filters: {} }, "a/cheap");
  expect(plan.notes.map((n) => n.tokens).sort((a, b) => a - b)).toEqual([1024, 10_240]);
  expect(plan.tokens).toBe(11_264);
  const readingAlone = (11_264 * 0.1) / 1e6;
  expect(plan.estimatedCost!).toBeGreaterThan(readingAlone);
  expect(plan.estimatedCost!).toBeLessThan(readingAlone * 6);
});

test("a long question is counted with every request it goes into", () => {
  const notes = Array.from({ length: 10 }, () => ({ tokens: 300 }));
  const question = "why ".repeat(1000); // 1000 tokens, sent with ten notes and with the report
  expect(estimate(notes, "a/cheap", question).tokens - estimate(notes, "a/cheap").tokens).toBe(11_000);
});

test("free models cost nothing, and an unknown price is not guessed", async () => {
  const { engine } = notesEngine({ "a.md": "x" });
  const scope = { kind: "filters", filters: {} } as const;
  expect((await planRun(engine, "Q", scope, "a/free:free")).estimatedCost).toBe(0);
  expect((await planRun(engine, "Q", scope, "someone/unlisted")).estimatedCost).toBeNull();
});
