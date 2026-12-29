import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Report } from "@/lib/analysis/types";
import { AUTO_FREE, resolveModel } from "@/lib/catalog";
import { LOST_ACCESS } from "@/lib/engine/errors";
import { getReport, putReport } from "@/lib/reports";
import {
  atListPrice, careful, decisions, everything, freshStart, go, httpError, loadModels, later, notesEngine, open, pathIn, readCount, run,
  reply, scriptedModel, settled, when, type chromeLocks,
} from "./analysis-fakes";

const cheap = { id: "a/cheap", prompt: "0.0000001", completion: "0.0000004" };
const dear = { id: "b/dear", prompt: "0.000003", completion: "0.000015" };
const free = { id: "a/free:free" };
const billed = (req: Parameters<typeof careful>[0]) => atListPrice(req, careful(req));
const never = () => new Promise<never>(() => {});
let locks: ReturnType<typeof chromeLocks>;

beforeEach(async () => {
  locks = await freshStart(cheap, dear, free);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Reads a few notes, then pauses. */
async function paused(o: { notes?: number; model?: string; ask?: Parameters<typeof scriptedModel>[0] } = {}) {
  let chosen = o.model ?? "a/cheap";
  const fake = notesEngine(decisions(o.notes ?? 30));
  const model = scriptedModel(o.ask ?? billed);
  const analysis = open(fake, model.ask, { model: () => chosen });
  const id = await analysis.start(await analysis.plan("Q?", everything));
  await when(analysis, id, (r) => readCount(r) >= 5);
  await analysis.pause(id);
  const report = await settled(analysis, id);
  return { fake, model, analysis, id, report, choose: (m: string) => void (chosen = m) };
}

// ---- looking ahead ----------------------------------------------------------

test("looking ahead sends nothing and changes nothing", async () => {
  const { fake, model, analysis, id, report } = await paused();
  fake.broken.add("Log/020.md");
  fake.write("Log/001.md", "Decision: this has changed");
  const asked = model.requests.length;
  const seen: Report[] = [];
  analysis.subscribe((r) => seen.push(r));
  fake.syncs = 0;
  for (const step of ["resume", "retry", "rerun"] as const) await analysis.preview(id, step);
  expect(fake.syncs).toBe(0);
  expect(model.requests).toHaveLength(asked);
  expect(seen).toEqual([]);
  expect(await getReport(id)).toEqual(report);
});

test("a folder that can no longer be read is named, instead of offering to read every note again", async () => {
  const fake = notesEngine(decisions(5));
  const analysis = open(fake, scriptedModel().ask);
  const { id } = await run(analysis);
  fake.engine.readNote = async () => {
    throw new Error(LOST_ACCESS);
  };
  await expect(analysis.preview(id, "rerun")).rejects.toThrow(/no longer read this folder/);
});

test("the question isn't sent to be searched by meaning either", async () => {
  const fake = notesEngine({ ...decisions(3), "Log/old.md": "Decision: we picked blue paint" });
  const analysis = open(fake, scriptedModel().ask);
  const { id, notes } = await run(analysis, { kind: "relevant" }, "Which option was picked?");
  fake.write("Log/new.md", "Decision: we picked another option");
  fake.write("Log/001.md", "This one is about something else now");
  fake.searches.length = 0;
  expect((await analysis.preview(id, "rerun")).notes).toBe(2);
  expect(fake.searches.length).toBeGreaterThan(0);
  expect(new Set(fake.searches.map((s) => s.mode))).toEqual(new Set(["keyword"]));
  await go(analysis, id, "rerun");
  // what the report covered stays, though the words no longer match
  expect((await settled(analysis, id)).notes.map((n) => n.path)).toEqual([...notes.map((n) => n.path), "Log/new.md"]);
});

test("continuing a paused run asks nothing, and keeps to the limit it had", async () => {
  const { analysis, model, id, report, choose } = await paused();
  choose("b/dear"); // chosen for chat since, which is no reason to use it here
  const next = await analysis.preview(id, "resume");
  expect(next).toMatchObject({ step: "resume", notes: 30 - readCount(report), model: "a/cheap", modelChanged: false, needsYes: false });
  expect(next.estimatedCost).toBeGreaterThan(0);
  expect(next.estimatedCost).toBeLessThan(report.estimatedCost!);
  await analysis.proceed(id, next);
  const done = await settled(analysis, id);
  expect(done).toMatchObject({ state: "done", estimatedCost: report.estimatedCost });
  expect(new Set(model.requests.map((r) => r.model))).toEqual(new Set(["a/cheap"]));
});

test("continuing asks when what is left no longer fits in what was agreed to", async () => {
  const { analysis, id, fake } = await paused();
  for (let i = 20; i < 30; i++) fake.write(`Log/0${i}.md`, "It grew a lot. ".repeat(5000));
  expect(await analysis.preview(id, "resume")).toMatchObject({ modelChanged: false, needsYes: true });
});

test("after the cost stop it asks, and an old answer doesn't count", async () => {
  const { analysis, id, report } = await paused({ ask: (req) => ({ ...careful(req), cost: 0.0004 }), notes: 40 });
  const early = { ...(await analysis.preview(id, "resume")), needsYes: false };
  let stopped = report;
  if (stopped.state !== "over-budget") {
    await go(analysis, id, "resume");
    stopped = await settled(analysis, id);
  }
  expect(stopped.state).toBe("over-budget");
  const next = await analysis.preview(id, "resume");
  expect(next).toMatchObject({ needsYes: true, modelChanged: false });
  await expect(analysis.proceed(id, early)).rejects.toThrow(/changed in the meantime/);
  await analysis.proceed(id, next);
  const after = await settled(analysis, id);
  expect(after.cost).toBeLessThanOrEqual(stopped.cost + next.estimatedCost! * 1.25 + 4 * 0.0004);
});

test("retrying and running again ask when there is something to read or to write at a cost", async () => {
  const fake = notesEngine(decisions(6));
  fake.broken.add("Log/004.md");
  const analysis = open(fake, scriptedModel(billed).ask, { model: () => "a/cheap" });
  const { id } = await run(analysis);
  expect(await analysis.preview(id, "retry")).toMatchObject({ notes: 1, needsYes: true });
  fake.broken.clear();
  await go(analysis, id, "retry");
  await settled(analysis, id);
  expect(await analysis.preview(id, "rerun")).toMatchObject({ notes: 0, tokens: 0, estimatedCost: 0, needsYes: false });
  fake.notes.delete("Log/002.md"); // nothing to read, but the report still speaks of it
  const next = await analysis.preview(id, "rerun");
  expect(next).toMatchObject({ notes: 0, needsYes: true });
  expect(next.estimatedCost).toBeGreaterThan(0);
});

test("a free model still asks before it reads anything", async () => {
  const fake = notesEngine(decisions(3));
  const analysis = open(fake, scriptedModel().ask);
  const { id } = await run(analysis);
  fake.write("Log/new.md", "Decision: a new one was made");
  expect(await analysis.preview(id, "rerun")).toMatchObject({ notes: 1, estimatedCost: 0, needsYes: true });
});

// ---- another model ----------------------------------------------------------

test("a free run whose model has gone doesn't move to a paid one without a yes", async () => {
  const { analysis, model, id, choose } = await paused({ model: "a/free:free" });
  const old = await analysis.preview(id, "resume");
  choose("b/dear");
  await loadModels(cheap, dear);
  const asked = model.requests.length;
  await expect(analysis.proceed(id, old)).rejects.toThrow(/isn't available any more/);
  const next = await analysis.preview(id, "resume");
  expect(next).toMatchObject({ model: "b/dear", modelChanged: true, needsYes: true });
  expect(next.estimatedCost).toBeGreaterThan(0);
  await expect(analysis.proceed(id, { ...next, needsYes: false })).rejects.toThrow(/changed in the meantime/);
  expect(model.requests).toHaveLength(asked);
  expect((await analysis.get(id))?.model).toBe("a/free:free");

  choose("a/cheap"); // what counts is what the user said yes to
  await analysis.proceed(id, next);
  const report = await settled(analysis, id);
  expect(report).toMatchObject({ state: "done", model: "b/dear" });
  expect(new Set(model.requests.slice(asked).map((r) => r.model))).toEqual(new Set(["b/dear"]));
});

test("another model needs a yes even when it is free", async () => {
  const { analysis, id, choose } = await paused();
  choose("a/free:free");
  await loadModels(free);
  expect(await analysis.preview(id, "resume")).toMatchObject({ model: "a/free:free", modelChanged: true, estimatedCost: 0, needsYes: true });
});

test("an agreed model that goes before the yes is refused", async () => {
  const { analysis, model, id, choose } = await paused({ model: "a/free:free" });
  choose("b/dear");
  await loadModels(cheap, dear);
  const next = await analysis.preview(id, "resume");
  await loadModels(cheap);
  const asked = model.requests.length;
  await expect(analysis.proceed(id, next)).rejects.toThrow(/Dear isn't available any more|b\/dear isn't available any more/i);
  expect(model.requests).toHaveLength(asked);
});

test("a model that isn't on the list, and never was, is kept", async () => {
  const { analysis, id, model, choose } = await paused({ model: "someone/unlisted" });
  choose("b/dear");
  expect(await analysis.preview(id, "resume")).toMatchObject({ model: "someone/unlisted", modelChanged: false, estimatedCost: null, needsYes: false });
  await go(analysis, id, "resume");
  await settled(analysis, id);
  expect(new Set(model.requests.map((r) => r.model))).toEqual(new Set(["someone/unlisted"]));
});

test("a refused model is only replaced after a yes, and only when another one is chosen", async () => {
  const fake = notesEngine(decisions(3));
  let chosen = "a/free:free";
  const model = scriptedModel((req) => {
    if (req.model === "a/free:free") throw httpError(404, "No endpoints found matching your data policy");
    return billed(req);
  });
  const analysis = open(fake, model.ask, { model: () => chosen });
  const { id } = await run(analysis);
  expect(await analysis.preview(id, "resume")).toMatchObject({ model: "a/free:free", modelChanged: false, needsYes: false });
  chosen = "a/cheap";
  expect(await analysis.preview(id, "resume")).toMatchObject({ model: "a/cheap", modelChanged: true, needsYes: true });
  await go(analysis, id, "resume");
  await settled(analysis, id);
  chosen = "b/dear"; // the refusal is over, so the report stays with the model that worked
  fake.write("Log/new.md", "Decision: something new came up");
  expect(await analysis.preview(id, "rerun")).toMatchObject({ model: "a/cheap", modelChanged: false });
});

test("a model that may train on notes is no longer the best free one", async () => {
  await freshStart(cheap, free, { id: "b/other:free" });
  expect(resolveModel(AUTO_FREE)).toBe("a/free:free");
  const model = scriptedModel((req) => {
    if (req.model === "a/free:free") throw httpError(404, "No endpoints found matching your data policy");
    return billed(req);
  });
  const analysis = open(notesEngine(decisions(3)), model.ask, { model: () => resolveModel(AUTO_FREE) });
  const { id } = await run(analysis);
  await vi.waitFor(() => expect(resolveModel(AUTO_FREE)).toBe("b/other:free"));
  expect(await analysis.preview(id, "resume")).toMatchObject({ model: "b/other:free", modelChanged: true, needsYes: true });
});

test("answers still on their way when a run is paused count before it goes on", async () => {
  const waiting: (() => void)[] = [];
  const model = scriptedModel(async (req) => {
    if (model.requests.length <= 4) await new Promise<void>((r) => waiting.push(r));
    return { ...billed(req), ...(model.requests.length <= 4 && { cost: 1 }) };
  });
  const analysis = open(notesEngine(decisions(10)), model.ask, { model: () => "a/cheap" });
  const id = await analysis.start(await analysis.plan("Q?", everything));
  await vi.waitFor(() => expect(waiting).toHaveLength(4));
  await analysis.pause(id);
  const early = await analysis.preview(id, "resume");
  expect(early.needsYes).toBe(false);
  waiting[0]();
  await when(analysis, id, (r) => r.cost === 1);
  await expect(analysis.proceed(id, early)).rejects.toThrow(/changed in the meantime/);
  const next = await analysis.preview(id, "resume");
  expect(next).toMatchObject({ needsYes: true, notes: 9 });
  await analysis.proceed(id, next);
  expect((await analysis.get(id))?.state).toBe("running");
  expect((await analysis.get(id))?.estimatedCost).toBeCloseTo(1 + next.estimatedCost!, 8);
  waiting.forEach((r) => r());
  expect(await settled(analysis, id)).toMatchObject({ state: "over-budget" }); // the other three cost more than was agreed too
  expect(model.requests).toHaveLength(4);
});

test("a running run stays with its model when that leaves the list, and still stops itself", async () => {
  const model = scriptedModel(async (req) => {
    if (model.requests.length === 6) await loadModels(dear);
    return { ...careful(req), cost: null, input: 20_000, output: 100 };
  });
  const analysis = open(notesEngine(decisions(40)), model.ask, { model: () => "a/cheap" });
  const report = await run(analysis);
  expect(report.state).toBe("over-budget");
  expect(new Set(model.requests.map((r) => r.model))).toEqual(new Set(["a/cheap"]));
  expect(model.requests.length).toBeLessThan(15);
});

// ---- more to do than was agreed ---------------------------------------------

test("notes added after the yes aren't read on the strength of it", async () => {
  const fake = notesEngine(decisions(1));
  const model = scriptedModel(billed);
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const first = await run(analysis);
  fake.write("Log/new.md", "Decision: something new came up");
  const agreed = await analysis.preview(first.id, "rerun");
  for (let i = 0; i < 200; i++) fake.write(`Log/import-${i}.md`, "Decision: imported from elsewhere");
  model.requests.length = 0;
  await expect(analysis.proceed(first.id, agreed)).rejects.toThrow(/more to do now than you agreed to/);
  expect(model.requests).toHaveLength(0);
  expect(await analysis.get(first.id)).toEqual(first);

  const next = await analysis.preview(first.id, "rerun");
  expect(next.notes).toBe(201);
  await analysis.proceed(first.id, next);
  expect((await settled(analysis, first.id)).notes).toHaveLength(202);
});

test("notes that only turn up once the folder is checked aren't read either", async () => {
  const fake = notesEngine(decisions(3));
  const model = scriptedModel(billed);
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const { id } = await run(analysis);
  const { sync } = fake.engine;
  fake.engine.sync = async () => (fake.write("Log/new.md", "Decision: found by the check"), sync());
  const agreed = await analysis.preview(id, "rerun");
  expect(agreed).toMatchObject({ notes: 0, needsYes: false });
  model.requests.length = 0;
  await expect(analysis.proceed(id, agreed)).rejects.toThrow(/more to do now/);
  expect(model.requests).toHaveLength(0);
  expect(await analysis.preview(id, "rerun")).toMatchObject({ notes: 1, needsYes: true });
});

test.each(["a/cheap", "a/free:free", "someone/unlisted"])("the same number of notes, but far longer ones, is more too (%s)", async (chosen) => {
  const fake = notesEngine(decisions(3));
  const model = scriptedModel(billed);
  const analysis = open(fake, model.ask, { model: () => chosen });
  const { id } = await run(analysis);
  fake.write("Log/001.md", "Decision: a little longer now");
  const agreed = await analysis.preview(id, "rerun");
  fake.write("Log/001.md", "Decision: a lot longer now\n" + "word ".repeat(100_000));
  await expect(analysis.proceed(id, agreed)).rejects.toThrow(/more to do now/);
});

test("fewer notes than agreed is fine, and nothing left to do is not an error", async () => {
  const fake = notesEngine(decisions(5));
  const model = scriptedModel(billed);
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const first = await run(analysis);
  const before = { ...fake.notes.get("Log/001.md")! };
  fake.write("Log/001.md", "Decision: something else");
  const agreed = await analysis.preview(first.id, "rerun");
  fake.write("Log/001.md", before);
  model.requests.length = 0;
  await analysis.proceed(first.id, agreed);
  expect(await analysis.get(first.id)).toEqual(first);
  expect(model.requests).toHaveLength(0);
});

// ---- tabs and devices -------------------------------------------------------

test("a run picked up from a closed tab keeps its model and its limit", async () => {
  const fake = notesEngine(decisions(20));
  const stuck = scriptedModel((req, nth) => (nth > 9 ? never() : billed(req)));
  const before = open(fake, stuck.ask, { model: () => "a/cheap" });
  const id = await before.start(await before.plan("Q?", everything));
  await vi.waitFor(async () => expect(readCount((await getReport(id))!)).toBe(9), { timeout: 4000 });
  const { estimatedCost } = (await getReport(id))!;
  locks.closeTab();
  await later();

  const model = scriptedModel((req) => ({ ...billed(req), cost: 0.001 }));
  const after = open(fake, model.ask, { model: () => "b/dear" });
  const next = await after.preview(id, "resume");
  expect(next).toMatchObject({ model: "a/cheap", needsYes: false, notes: 11 });
  await after.proceed(id, next);
  const report = await settled(after, id);
  expect(report.state).toBe("over-budget"); // at the limit that was set in the first tab
  expect(report.estimatedCost).toBe(estimatedCost);
  expect(report.cost).toBeLessThanOrEqual(estimatedCost! * 1.25 + 4 * 0.001);
  expect(new Set(model.requests.map((r) => r.model))).toEqual(new Set(["a/cheap"]));
});

test("a run that is going in another tab can't be looked ahead of or taken over", async () => {
  const fake = notesEngine(decisions(8));
  const one = open(fake, scriptedModel(never).ask);
  const id = await one.start(await one.plan("Q?", everything));
  const two = open(fake, scriptedModel().ask);
  await expect(two.preview(id, "resume")).rejects.toThrow(/another tab/);
});

test("a tab that has taken over hears when the run in the other one stops", async () => {
  const fake = notesEngine(decisions(8));
  let letGo = () => {};
  const stuck = scriptedModel(async (req, n) => (n > 2 && (await new Promise<void>((r) => (letGo = r))), careful(req)));
  const one = open(fake, stuck.ask);
  const id = await one.start(await one.plan("Q?", everything));
  await vi.waitFor(async () => expect(readCount((await getReport(id))!)).toBeGreaterThan(0));
  const two = open(fake, scriptedModel().ask);
  const heard: string[] = [];
  two.subscribe((r) => heard.push(r.state));
  expect((await two.list())[0].state).toBe("running");
  await new Promise((r) => setTimeout(r, 20));
  expect(heard).toEqual([]);
  locks.closeTab();
  await vi.waitFor(() => expect(heard).toEqual(["paused"]));
  letGo();
  // and Pause shows what is so, in a window that still says it is going
  await two.pause(id);
  expect(heard).toEqual(["paused", "paused"]);
});

test("another tab that finished the run meanwhile leaves nothing to agree to", async () => {
  const { fake, analysis, id } = await paused();
  const model = scriptedModel(billed);
  const other = open(fake, model.ask, { model: () => "a/cheap" });
  const old = await other.preview(id, "resume");
  await go(analysis, id, "resume");
  const done = await settled(analysis, id);
  await other.proceed(id, old);
  expect(model.requests).toHaveLength(0);
  expect(await other.get(id)).toEqual(done);
});

test("a paused report that arrived from another device asks first, since its limit stayed there", async () => {
  const { fake, model, analysis, report } = await paused();
  await putReport({ ...report, id: "from-elsewhere", vaultId: "their-id" });
  const next = await analysis.preview("from-elsewhere", "resume");
  expect(next.needsYes).toBe(true);
  const asked = model.requests.length;
  await expect(analysis.proceed("from-elsewhere", { ...next, needsYes: false })).rejects.toThrow(/changed in the meantime/);
  expect(model.requests).toHaveLength(asked);
  await analysis.proceed("from-elsewhere", next);
  expect(await settled(analysis, "from-elsewhere")).toMatchObject({ state: "done" });
  expect(fake.notes.size).toBe(30);
});

test("a finished report from another device isn't written again when nothing has changed", async () => {
  const { model, analysis, id } = await paused({ notes: 8 });
  await go(analysis, id, "resume");
  const done = await settled(analysis, id);
  await putReport({ ...done, id: "from-elsewhere" });
  expect(await analysis.preview("from-elsewhere", "rerun")).toMatchObject({ notes: 0, tokens: 0, needsYes: false });
  const asked = model.requests.length;
  await go(analysis, "from-elsewhere", "rerun");
  expect(model.requests).toHaveLength(asked);
});

test("saying yes twice starts one run", async () => {
  let held = Promise.resolve();
  const { analysis, model, id } = await paused({ ask: async (req) => (await held, billed(req)) });
  const next = await analysis.preview(id, "resume");
  let answer = () => {};
  held = new Promise((r) => (answer = r));
  await Promise.all([analysis.proceed(id, next), analysis.proceed(id, next)]); // neither waits for the run to end
  await analysis.proceed(id, next);
  answer();
  await settled(analysis, id);
  const read = model.of("read").map(pathIn);
  expect(new Set(read).size).toBe(read.length);
  expect(model.of("write")).toHaveLength(1);
});

test("saying yes twice doesn't try a failed note twice as often", async () => {
  const fake = notesEngine(decisions(2));
  const model = scriptedModel((req) => (req.task === "read" && pathIn(req) === "Log/001.md" ? reply("I can't tell.") : billed(req)));
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const { id } = await run(analysis);
  const next = await analysis.preview(id, "retry");
  model.requests.length = 0;
  await Promise.all([analysis.proceed(id, next), analysis.proceed(id, next)]);
  await settled(analysis, id);
  expect(model.of("read")).toHaveLength(2); // once, and once more because the answer was no use
});

test("pausing while a report is about to run again wins too", async () => {
  const { analysis, model, id } = await paused();
  const next = await analysis.preview(id, "resume");
  const asked = model.requests.length;
  const going = analysis.proceed(id, next);
  await analysis.pause(id);
  await going;
  await new Promise((r) => setTimeout(r, 20));
  expect(model.requests).toHaveLength(asked);
  expect((await analysis.get(id))?.state).toBe("paused");
  await go(analysis, id, "resume");
  expect((await settled(analysis, id)).state).toBe("done");
});

test("pausing while Continue is worked out wins, also with answers from before still on their way", async () => {
  const fake = notesEngine(decisions(12));
  const waiting: (() => void)[] = [];
  const model = scriptedModel(async (req) => (await new Promise<void>((r) => waiting.push(r)), careful(req)));
  const analysis = open(fake, model.ask, { model: () => "a/cheap" });
  const id = await analysis.start(await analysis.plan("What was decided?", everything));
  await vi.waitFor(() => expect(model.requests).toHaveLength(4));
  await analysis.pause(id);
  const next = await analysis.preview(id, "resume");
  const { listNotes } = fake.engine;
  fake.engine.listNotes = async (q) => (await new Promise((r) => setTimeout(r, 30)), listNotes(q)); // a large vault
  const going = analysis.proceed(id, next);
  await new Promise((r) => setTimeout(r, 5));
  await analysis.pause(id); // its chat was deleted
  await going;
  waiting.splice(0).forEach((r) => r());
  expect((await settled(analysis, id)).state).toBe("paused");
  expect(model.requests).toHaveLength(4);
});

test("a yes from before a pause doesn't count any more", async () => {
  const { analysis, model, id } = await paused();
  const next = await analysis.preview(id, "resume");
  const asked = model.requests.length;
  await analysis.pause(id);
  await analysis.proceed(id, next);
  await new Promise((r) => setTimeout(r, 20));
  expect(model.requests).toHaveLength(asked);
  expect((await analysis.get(id))?.state).toBe("paused");
});

test("a step that fails to start doesn't keep the report locked", async () => {
  const { fake, analysis, id } = await paused();
  const next = await analysis.preview(id, "resume");
  const { listNotes } = fake.engine;
  fake.engine.listNotes = async () => {
    throw new Error("The index is damaged.");
  };
  await expect(analysis.proceed(id, next)).rejects.toThrow(/damaged/);
  fake.engine.listNotes = listNotes;
  await analysis.proceed(id, next);
  expect((await settled(analysis, id)).state).toBe("done");
});

test("trying again after not one note could be read reads them", async () => {
  const fake = notesEngine(decisions(3));
  Object.keys(decisions(3)).forEach((p) => fake.broken.add(p));
  const analysis = open(fake, scriptedModel().ask);
  const first = await run(analysis, { kind: "notes", paths: Object.keys(decisions(3)) });
  expect(first.state).toBe("failed");
  fake.broken.clear();
  // nothing was sent the first time, so the yes from then still holds
  expect(await analysis.preview(first.id, "resume")).toMatchObject({ notes: 3, needsYes: false });
  await go(analysis, first.id, "resume");
  const ended = await settled(analysis, first.id);
  expect(ended).toMatchObject({ state: "done" });
  expect(ended.error).toBeUndefined();
});

test("deleting a report while it is about to run again wins", async () => {
  const fake = notesEngine(decisions(20));
  const model = scriptedModel();
  const analysis = open(fake, model.ask);
  const { id } = await run(analysis);
  fake.write("Log/new.md", "Decision: something new came up");
  const next = await analysis.preview(id, "rerun");
  model.requests.length = 0;
  const { sync } = fake.engine;
  let removed: Promise<void> | undefined;
  fake.engine.sync = async () => {
    removed ??= analysis.remove(id); // while the new run is being worked out
    await new Promise((r) => setTimeout(r, 10));
    return sync();
  };
  await analysis.proceed(id, next);
  await removed;
  await new Promise((r) => setTimeout(r, 20));
  expect(model.requests).toHaveLength(0);
  expect(await analysis.list()).toEqual([]);
});
