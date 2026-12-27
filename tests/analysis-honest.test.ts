import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { planRun } from "@/lib/analysis/plan";
import type { Scope } from "@/lib/analysis/types";
import { atListPrice, careful, findings, freshStart, go, notesEngine, open, reply, run, scriptedModel, settled } from "./analysis-fakes";

beforeEach(async () => {
  await freshStart({ id: "a/free:free" }, { id: "a/cheap", prompt: "0.0000001", completion: "0.0000004" }, { id: "a/small", context: 8000 });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ---- notes that couldn't be opened ------------------------------------------

const pricing = () => {
  const fake = notesEngine({
    "Work/a.md": { text: "Decision: pricing goes up in May", tags: ["money"], date: "2026-02-01" },
    "Work/b.md": { text: "Decision: pricing goes down in June", tags: ["money"], date: "2026-02-02" },
    "Home/c.md": { text: "Decision: pricing at home", tags: ["money"], date: "2026-02-02" },
  });
  fake.broken.add("Home/c.md").add("Work/b.md");
  return fake;
};

test.each<[string, Scope]>([
  ["relevant notes", { kind: "relevant", filters: { folder: "Work" } }],
  ["a tag", { kind: "filters", filters: { folder: "Work", tags: ["money"] } }],
  ["a date", { kind: "filters", filters: { folder: "Work", after: "2026-01-15" } }],
])("a run over %s names the notes it couldn't look into", async (_, scope) => {
  const fake = pricing();
  const plan = await planRun(fake.engine, "What was decided about pricing?", scope, "a/cheap");
  expect(plan.unsure).toEqual(["Work/b.md"]);
  expect(plan.notes.map((n) => n.path)).not.toContain("Work/b.md");
  const report = await run(open(fake, scriptedModel().ask), scope, "What was decided about pricing?");
  expect(report.unsure).toEqual(["Work/b.md"]);
  expect(report.markdown).toContain("1 note couldn't be opened, so it isn't known whether it belongs here: Work/b.md");
});

test("several are counted and all named, and none are mentioned when there are none", async () => {
  const fake = pricing();
  const scope: Scope = { kind: "relevant" };
  const report = await run(open(fake, scriptedModel().ask), scope, "pricing");
  expect(report.markdown).toContain("2 notes couldn't be opened, so it isn't known whether they belong here: Home/c.md, Work/b.md");
  fake.broken.clear();
  expect((await run(open(fake, scriptedModel().ask), scope, "pricing")).markdown).not.toContain("couldn't be opened");
});

test("a note that belongs for certain is tried, not left open", async () => {
  const plan = await planRun(pricing().engine, "Q", { kind: "filters", filters: { folder: "Work" } }, "a/cheap");
  expect(plan.unsure).toEqual([]);
  expect(plan.notes.map((n) => n.path)).toContain("Work/b.md");
});

test("a folder is the same one however it is written", async () => {
  const plan = await planRun(pricing().engine, "Q", { kind: "relevant", filters: { folder: "./work/" } }, "a/cheap");
  expect(plan.unsure).toEqual(["Work/b.md"]);
});

test("a picked note that can't be opened stays in the report when it is run again, and a deleted one goes", async () => {
  const fake = notesEngine({ "a.md": "Decision: one was made", "b.md": "Decision: two was made", "c.md": "Decision: three was made" });
  fake.broken.add("b.md");
  const analysis = open(fake, scriptedModel().ask);
  const { id } = await run(analysis, { kind: "notes", paths: ["a.md", "b.md", "c.md"] });
  fake.notes.delete("c.md");
  await go(analysis, id, "rerun");
  const report = await settled(analysis, id);
  expect(report.notes.map((n) => [n.path, n.status])).toEqual([["a.md", "read"], ["b.md", "failed"]]);
  expect(report.markdown).toContain("Read 1 of 2 notes. 1 could not be read.");
});

test("running again brings the open question up to date, for free when nothing else changed", async () => {
  const fake = pricing();
  fake.write("Work/d.md", { text: "Decision: soup on Mondays", date: "2026-01-20" });
  const model = scriptedModel((req) => atListPrice(req, careful(req)));
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const { id } = await run(analysis, { kind: "filters", filters: { folder: "Work", after: "2026-01-15" } });
  model.requests.length = 0;
  fake.broken.add("Work/z.md");
  fake.write("Work/d.md", { text: "Decision: soup on Mondays", date: "2026-03-20" }); // saved again unchanged, so it now comes first
  expect(await analysis.preview(id, "rerun")).toMatchObject({ notes: 0, estimatedCost: 0, needsYes: false });
  await go(analysis, id, "rerun");
  const report = await settled(analysis, id);
  expect(model.requests).toHaveLength(0);
  expect(report.markdown).toContain("2 notes couldn't be opened");
  expect(report.markdown).toContain("(Work/a.md:1)");

  fake.broken.clear(); // now it is known that b belongs, and it is read
  expect(await analysis.preview(id, "rerun")).toMatchObject({ notes: 1, needsYes: true });
  await go(analysis, id, "rerun");
  const after = await settled(analysis, id);
  expect(after.unsure).toEqual([]);
  expect(after.markdown).toContain("Read 3 of 3 notes.");
  expect(after.markdown).not.toContain("couldn't be opened");
});

test("a rerun says when new notes were only looked for by their words", async () => {
  const fake = notesEngine({ "a.md": "Decision: pricing goes up" });
  const { status } = fake.engine;
  const analysis = open(fake, scriptedModel().ask);
  const { id, markdown } = await run(analysis, { kind: "relevant" }, "pricing");
  fake.engine.status = async () => ({ ...(await status()), embedded: 1 });
  expect(markdown).not.toContain("by their words");
  fake.write("b.md", "Decision: pricing goes down");
  await go(analysis, id, "rerun");
  expect((await settled(analysis, id)).markdown).toContain("Notes added since the first run were looked for by their words only, not by meaning.");
});

// ---- answers that can't be trusted ------------------------------------------

const todo = { claim: "The landlord still has to be emailed", quote: "- [ ] Email the landlord" };

test.each([
  ["cut off", (whole: string) => reply(whole.slice(0, -12), { truncated: true })],
  ["broken", (whole: string) => reply(whole.replace("landlord\"", 'landlord" now"'))],
  ["empty but cut off", () => reply('{"findings": []} The note', { truncated: true })],
])("an answer that is %s is asked for again instead of counting as nothing", async (_, spoil) => {
  const fake = notesEngine({ "todo.md": "- [ ] Email the landlord\n- [x] Pay the rent\n" });
  const model = scriptedModel((req, nth) => (req.task !== "read" ? careful(req) : nth === 1 ? spoil(findings(todo)) : reply(findings(todo))));
  const report = await run(open(fake, model.ask));
  expect(model.of("read")).toHaveLength(2);
  expect(report.notes[0].findings).toHaveLength(1);

  const never = scriptedModel(() => spoil(findings(todo)));
  const failed = await run(open(fake, never.ask));
  expect(failed.notes[0]).toMatchObject({ status: "failed", findings: [] });
  expect(failed.markdown).not.toContain("Nothing in these notes");
});

test("a report that never gets past thinking is asked for again", async () => {
  const model = scriptedModel((req) =>
    req.task === "read" ? careful(req) : model.of("write").length === 1 ? reply("<think>I could cite [1] here, but") : reply("All good [1]."),
  );
  const { markdown } = await run(open(notesEngine({ "a.md": "Decision: ship it on Friday" }), model.ask));
  expect(markdown).toMatch(/^All good \(a\.md:1\)\./);
});

// ---- quotations in what the model writes ------------------------------------

const team = { "Work/team.md": "# Team\n\nDana is doing really well this quarter.\n" };
const real = { claim: "Dana does well", quote: "Dana is doing really well this quarter" };

test("a quotation the model makes up in the report is taken out, and the coverage says so", async () => {
  const model = scriptedModel((req) =>
    req.task === "read"
      ? reply(findings(real))
      : reply('You wrote: "I will fire Dana on Monday" [1]. Yet "Dana is doing really well this quarter" [1].\n\n> Dana has to go this week [1]'),
  );
  const { markdown } = await run(open(notesEngine(team), model.ask));
  expect(markdown).not.toMatch(/fire Dana|has to go/);
  expect(markdown).toContain("You wrote: (unconfirmed quote left out) (Work/team.md:3).");
  expect(markdown).toContain('Yet "Dana is doing really well this quarter" (Work/team.md:3).');
  expect(markdown).toContain("2 quotations in this report didn't match any quote checked against your notes, so they are no longer shown as quotations.");
});

test("nothing is said about quotations when they all match", async () => {
  const model = scriptedModel((req) => (req.task === "read" ? reply(findings(real)) : reply('"Dana is doing really well" [1].')));
  const { markdown } = await run(open(notesEngine(team), model.ask));
  expect(markdown).toContain('"Dana is doing really well" (Work/team.md:3).');
  expect(markdown).not.toContain("quotation");
});

test("a quotation made up inside a finding doesn't get into the report, the export or the count of what was read", async () => {
  const model = scriptedModel((req) =>
    req.task === "read" ? reply(findings({ ...real, claim: 'The owner says "Dana has to go on Monday", though she does well' })) : reply("No numbers here."),
  );
  const analysis = open(notesEngine(team), model.ask);
  const report = await run(analysis);
  expect(report.notes[0].findings[0].claim).toBe("The owner says (unconfirmed quote left out), though she does well");
  expect(report.droppedQuotes).toBe(1);
  expect(report.markdown + analysis.exportMarkdown(report)).not.toContain("has to go");
});

test("when the model won't condense, what it wrote is checked as well", async () => {
  const model = scriptedModel((req) => {
    if (req.task === "read") return careful(req);
    const numbers = [...new Set([...req.prompt.matchAll(/^\[(\d+)\]/gm)].map((m) => m[1]))];
    return reply(numbers.map((n) => `- You wrote "I will fire Dana on Monday" [${n}] ${"and so on ".repeat(90)}`).join("\n"));
  });
  const notes = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`Log/${i}.md`, `Decision: number ${i} ${"was the best of all ".repeat(20)}\n`]));
  const { markdown, state } = await run(open(notesEngine(notes), model.ask, { model: () => "a/small" }));
  expect(state).toBe("done");
  expect(model.of("write")).toHaveLength(0);
  expect(markdown).not.toContain("fire Dana");
  expect(markdown).toContain("60 quotations in this report didn't match");
});
