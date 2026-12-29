import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getReport, putReport } from "@/lib/reports";
import {
  atListPrice, careful, everything, findings, freshStart, go, httpError, notesEngine, open, pathIn, reply, run, scriptedModel, settled,
} from "./analysis-fakes";

beforeEach(async () => {
  await freshStart(
    { id: "a/cheap", prompt: "0.0000001", completion: "0.0000004" },
    { id: "a/dear", prompt: "0.000003", completion: "0.000015" },
    { id: "a/small", context: 8000, prompt: "0.0000001", completion: "0.0000004" },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const SECRET = "ZANZIBAR";
const notes = (more = 0) => ({
  "Private/diary.md": `Decision: ${SECRET} is the word for the safe`,
  "Private/plans.md": `Decision: ${SECRET} is where we go next`,
  "Work/a.md": "Decision: pricing goes up in May",
  "Work/b.md": "Decision: hiring is paused until June",
  ...Object.fromEntries(Array.from({ length: more }, (_, i) => [`Work/${i}.md`, `Decision: number ${i} ${"was the best of all ".repeat(20)}`])),
});
const TAKEN_OUT = "2 notes are in a folder you left out since, so they were taken out.";
const billed = (req: Parameters<typeof careful>[0]) => atListPrice(req, careful(req));
const secrets = (requests: { prompt: string }[]) => requests.filter((r) => r.prompt.includes(SECRET)).length;

test("going on with a report sends nothing from a folder that was left out since", async () => {
  const fake = notesEngine(notes());
  let broke = true;
  const model = scriptedModel((req) => {
    if (req.task === "write" && broke) throw httpError(402, "Insufficient credits");
    return billed(req);
  });
  const analysis = open(fake, model.ask, { model: () => "a/dear" });
  const stopped = await run(analysis);
  expect(stopped).toMatchObject({ state: "paused" });
  const all = await analysis.preview(stopped.id, "resume");
  model.requests.length = 0;
  broke = false;
  fake.leftOut = ["Private"];
  const next = await analysis.preview(stopped.id, "resume");
  expect(next.tokens).toBeLessThan(all.tokens);
  expect(await getReport(stopped.id)).toEqual(stopped); // looking ahead changes nothing
  await analysis.proceed(stopped.id, next);
  const report = await settled(analysis, stopped.id);
  expect(secrets(model.requests)).toBe(0);
  expect(report).toMatchObject({ state: "done", leftOut: 2 });
  expect(report.notes.map((n) => n.path)).toEqual(["Work/a.md", "Work/b.md"]);
  expect(report.markdown).toContain(`Read 2 of 2 notes.\n\n${TAKEN_OUT}`);
  expect(JSON.stringify(report) + analysis.exportMarkdown(report)).not.toContain(SECRET);
});

test("a folder left out during the reading isn't read any further, not even a note that is half read", async () => {
  const long = (word: string) => Array.from({ length: 1500 }, (_, i) => (i % 300 ? `Line ${i} of ${word}` : `Decision: ${word} ${i} was made`)).join("\n");
  const fake = notesEngine({ "Private/long.md": long(SECRET), "Work/long.md": long("pricing") });
  const model = scriptedModel((req) => {
    // the engine hears of it a little later than the run does
    if (secrets(model.requests) === 2) fake.leftOut = ["private/"];
    return billed(req);
  });
  const report = await run(open(fake, model.ask, { model: () => "a/small" }));
  expect(secrets(model.requests)).toBe(2);
  expect(model.of("read").filter((r) => pathIn(r) === "Work/long.md").length).toBeGreaterThan(2);
  expect(report).toMatchObject({ state: "done", leftOut: 1 });
  expect(report.markdown).toContain("1 note is in a folder you left out since, so it was taken out.");
  expect(JSON.stringify(report)).not.toContain(SECRET);
});

test("a folder left out while the findings are condensed is gone from every request after that", async () => {
  const work = Object.entries(notes(150)).filter(([path]) => path.startsWith("Work"));
  const fake = notesEngine({
    "Private/diary.md": { text: `Decision: ${SECRET} is the word for the safe`, date: "2026-03-01" }, // in the first group
    ...Object.fromEntries(work),
    "Private/plans.md": { text: `Decision: ${SECRET} is where we go next`, date: "2025-03-01" }, // in the last one
  });
  let before = 0;
  const model = scriptedModel((req) => {
    if (req.task === "read") return billed(req);
    if (!fake.leftOut.length) before = model.requests.length;
    fake.leftOut = ["Private"];
    const numbers = [...new Set([...req.prompt.matchAll(/\[(\d+)\]/g)].map((m) => m[1]))];
    return atListPrice(req, reply(numbers.map((n) => `- ${req.prompt.includes(SECRET) ? SECRET : "p"} [${n}]`).join("\n")));
  });
  const report = await run(open(fake, model.ask, { model: () => "a/small" }));
  const [already, after] = [model.requests.slice(0, before), model.requests.slice(before)];
  expect(secrets(already.filter((r) => r.task === "combine"))).toBe(1);
  expect(after.filter((r) => r.task === "combine").length).toBeGreaterThan(4);
  expect(secrets(after)).toBe(0);
  expect(report).toMatchObject({ state: "done", leftOut: 2 });
  expect(report.markdown).toContain(TAKEN_OUT);
  expect(report.markdown).not.toContain(SECRET);
});

test("nor is a report without citations asked for again with what was left out meanwhile", async () => {
  const fake = notesEngine(notes());
  const model = scriptedModel((req) => {
    if (req.task === "read") return billed(req);
    fake.leftOut = ["Private"];
    return model.of("write").length === 1 ? reply("No numbers.") : billed(req);
  });
  const report = await run(open(fake, model.ask, { model: () => "a/dear" }));
  expect(model.of("write").map((r) => r.prompt.includes(SECRET))).toEqual([true, false]);
  expect(report).toMatchObject({ state: "done", leftOut: 2 });
});

test("nor is anything sent by a request that was waiting for its turn", async () => {
  const fake = notesEngine(notes());
  let refused = false;
  const model = scriptedModel((req) => {
    if (req.task === "read" || refused) return billed(req);
    refused = true;
    fake.leftOut = ["Private"];
    throw httpError(429, "Rate limited");
  });
  const report = await run(open(fake, model.ask, { model: () => "a/cheap" }));
  expect(model.of("write").map((r) => r.prompt.includes(SECRET))).toEqual([true, false]);
  expect(report).toMatchObject({ state: "done", leftOut: 2 });
});

test("a folder that is taken back during the run is read after all", async () => {
  const fake = notesEngine(notes());
  const model = scriptedModel((req) => {
    if (model.requests.length === 1) fake.leftOut = ["Work"];
    if (model.requests.length === 2) fake.leftOut = [];
    return billed(req);
  });
  const report = await run(open(fake, model.ask, { model: () => "a/cheap" }));
  expect(report.notes.map((n) => n.status)).toEqual(["read", "read", "read", "read"]);
  expect(report.leftOut).toBeUndefined();
});

test("a finished report stays as it is until it is run again, and only then says what was taken out", async () => {
  const fake = notesEngine(notes());
  const model = scriptedModel((req) => billed(req));
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const first = await run(analysis);
  fake.leftOut = ["Private"];
  model.requests.length = 0;
  for (const step of ["resume", "retry"] as const) {
    expect(await analysis.preview(first.id, step)).toMatchObject({ notes: 0, tokens: 0, needsYes: false });
    await go(analysis, first.id, step);
  }
  expect(await analysis.get(first.id)).toEqual(first);
  expect(await analysis.preview(first.id, "rerun")).toMatchObject({ notes: 0, needsYes: true });
  await go(analysis, first.id, "rerun");
  const again = await settled(analysis, first.id);
  expect(secrets(model.requests)).toBe(0);
  expect(again).toMatchObject({ state: "done", leftOut: 2 });
  expect(again.markdown).toContain(TAKEN_OUT);

  fake.leftOut = [];
  await go(analysis, first.id, "rerun");
  const back = await settled(analysis, first.id);
  expect(back.notes).toHaveLength(4);
  expect(back.leftOut).toBeUndefined();
  expect(back.markdown).not.toContain("left out since");
});

test("reading the failed notes again leaves out the rest of the folder too", async () => {
  const fake = notesEngine(notes());
  fake.broken.add("Work/b.md").add("Private/plans.md");
  const model = scriptedModel((req) => billed(req));
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const { id } = await run(analysis);
  fake.broken.clear();
  fake.leftOut = ["Private"];
  model.requests.length = 0;
  expect(await analysis.preview(id, "retry")).toMatchObject({ notes: 1, needsYes: true });
  await go(analysis, id, "retry");
  expect(await settled(analysis, id)).toMatchObject({ state: "done", leftOut: 2 });
  expect(model.of("read").map(pathIn)).toEqual(["Work/b.md"]);
  expect(secrets(model.requests)).toBe(0);
});

test("made-up quotes go with the notes they were made up for", async () => {
  const fake = notesEngine(notes());
  let broke = true;
  const model = scriptedModel((req) => {
    if (req.task === "write" && broke) throw httpError(402, "Insufficient credits");
    if (req.task !== "read") return billed(req);
    return reply(findings({ claim: "Real", quote: /Decision: .*/.exec(req.prompt)![0] }, { claim: "Made up", quote: "nobody ever wrote this" }));
  });
  const analysis = open(fake, model.ask, { model: () => "a/dear" });
  const { id, droppedQuotes } = await run(analysis);
  expect(droppedQuotes).toBe(4);
  broke = false;
  fake.leftOut = ["Private"];
  await go(analysis, id, "resume");
  expect((await settled(analysis, id)).droppedQuotes).toBe(2);
});

test("a copied report whose quotes name another note than the one they are kept under doesn't go round in circles", async () => {
  const fake = notesEngine(notes());
  const model = scriptedModel((req) => {
    if (req.task === "write" && model.requests.length < 6) throw httpError(402, "Insufficient credits");
    return billed(req);
  });
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const stopped = await run(analysis);
  await putReport({ ...stopped, notes: stopped.notes.map((n) => ({ ...n, findings: n.findings.map((f) => ({ ...f, path: "Private/odd.md" })) })) });
  fake.leftOut = ["Private"];
  await go(analysis, stopped.id, "resume");
  expect(await settled(analysis, stopped.id)).toMatchObject({ state: "done", leftOut: 2 });
});

test("when nothing is left, it says why, and goes on once a folder is taken back", async () => {
  const fake = notesEngine(notes());
  const model = scriptedModel();
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const plan = await analysis.plan("Q?", everything);
  fake.leftOut = ["Private", "Work"];
  const report = await settled(analysis, await analysis.start(plan));
  expect(model.requests).toHaveLength(0);
  const why = "All notes of this report are in folders you left out since.";
  expect(report).toMatchObject({ state: "failed", error: why });
  await expect(analysis.preview(report.id, "resume")).rejects.toThrow(why);
  fake.leftOut = ["Private"];
  await go(analysis, report.id, "resume");
  const ended = await settled(analysis, report.id);
  expect(ended).toMatchObject({ state: "done", leftOut: 2 });
  expect(ended.error).toBeUndefined();
  expect(secrets(model.requests)).toBe(0);
});
