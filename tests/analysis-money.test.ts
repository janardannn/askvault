import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openRouterAsk, type AskRequest } from "@/lib/analysis/ask";
import type { NextRun } from "@/lib/analysis/types";
import { getReport } from "@/lib/reports";
import {
  atListPrice, brokeOff, careful, decisions, everything, findings, freshStart, gaveUp, go, httpError, later, noteIn, notesEngine, open, pathIn,
  readCount, reply, run, scriptedModel, settled, waits, when, type chromeLocks,
} from "./analysis-fakes";
import { bodyOf } from "./helpers";

const LEEWAY = 1.25;
let locks: ReturnType<typeof chromeLocks>;

beforeEach(async () => {
  const price = { prompt: "0.0000001", completion: "0.0000004" };
  locks = await freshStart(
    { id: "a/32k", context: 32_000, ...price },
    { id: "a/128k", context: 128_000, ...price },
    { id: "a/dear", prompt: "0.000003", completion: "0.000015" },
    { id: "a/free:free" },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const REASONS = "because it was the best of all the options we had looked at so far, ";
const longNote = (i: number, more = "") => `# Day ${i}\n\nDecision: number ${i}${more} ${REASONS.repeat(12)}and that was that.\n`;
const longNotes = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`Log/${String(i).padStart(3, "0")}.md`, longNote(i)]));

/** Says about as much as real models do, and is billed for exactly that. */
const billed = (req: AskRequest) => {
  if (req.task === "read") {
    const lines = noteIn(req).split("\n").filter((l) => l.startsWith("Decision:"));
    return atListPrice(req, reply(findings(...lines.map((l) => ({ claim: `It was decided to go with ${l.slice(10, 130)}`, quote: l })))));
  }
  const numbers = [...new Set([...req.prompt.matchAll(/\[(\d+)\]/g)].map((m) => m[1]))];
  const words = req.task === "combine" ? "This option was picked over all of the others that were looked at at the time, " : "A choice ";
  return atListPrice(req, reply(numbers.map((n) => `- ${words.repeat(req.task === "combine" ? 4 : 1)}[${n}]`).join("\n")));
};

// ---- large reports ----------------------------------------------------------

const sizes = [["a/32k", 120], ["a/32k", 500], ["a/128k", 320], ["a/128k", 700]] as const;

test.each(sizes)("on %s, a report over %i notes is finished within its estimate, and so is every step after it", async (id, n) => {
  const fake = notesEngine(longNotes(n));
  fake.broken.add("Log/007.md");
  const model = scriptedModel(billed);
  const analysis = open(fake, model.ask, { model: () => id });
  const plan = await analysis.plan("What was decided?", everything);
  let report = await settled(analysis, await analysis.start(plan));
  expect(report.state).toBe("done");
  expect(report.cost).toBeLessThan(plan.estimatedCost! * LEEWAY);
  expect(model.of("combine").length).toBeGreaterThan(1);

  const steps: [NextRun["step"], () => unknown, number][] = [
    ["retry", () => fake.broken.clear(), 1],
    ["rerun", () => fake.write("Log/003.md", longNote(3, " after all")), 1],
    ["rerun", () => fake.notes.delete("Log/004.md"), 0],
  ];
  for (const [step, change, notes] of steps) {
    change();
    const next = await analysis.preview(report.id, step);
    expect(next).toMatchObject({ step, notes, model: id, modelChanged: false, needsYes: true });
    const before = report.cost;
    await analysis.proceed(report.id, next);
    report = await settled(analysis, report.id);
    expect(report, step).toMatchObject({ state: "done" });
    expect(report.error).toBeUndefined();
    const spent = report.cost - before;
    expect(spent, step).toBeLessThanOrEqual(next.estimatedCost! * LEEWAY);
    expect(spent, step).toBeGreaterThan(next.estimatedCost! * 0.4); // a number that is far too high doesn't help either
  }
  expect(readCount(report)).toBe(n - 1);
});

test.each(sizes)("on %s, a report over %i notes that stops while condensing goes on without paying twice", async (id, n) => {
  const fake = notesEngine(longNotes(n));
  let stopAfter = 3;
  const model = scriptedModel((req) => {
    // the first condensed pieces turn out far more expensive than on the list
    const answer = billed(req);
    return req.task === "combine" && stopAfter-- > 0 ? { ...answer, cost: 1 } : answer;
  });
  const analysis = open(fake, model.ask, { model: () => id });
  const stopped = await run(analysis);
  expect(stopped).toMatchObject({ state: "over-budget", markdown: "" });
  const paidFor = model.of("combine").map((r) => r.prompt.replace(/findings-\w+/g, ""));

  const next = await analysis.preview(stopped.id, "resume");
  expect(next).toMatchObject({ notes: 0, needsYes: true });
  await analysis.proceed(stopped.id, next);
  const report = await settled(analysis, stopped.id);
  expect(report.state).toBe("done");
  const all = model.of("combine").map((r) => r.prompt.replace(/findings-\w+/g, ""));
  expect(new Set(all).size).toBe(all.length);
  expect(all.length).toBeGreaterThanOrEqual(paidFor.length);
  expect(report.cost - stopped.cost).toBeLessThanOrEqual(next.estimatedCost! * LEEWAY);
});

test("once everything is condensed, only writing the report is left to pay for", async () => {
  let refused = true;
  const model = scriptedModel((req) => {
    if (req.task === "write" && refused) throw httpError(402, "Insufficient credits");
    return billed(req);
  });
  const analysis = open(notesEngine(longNotes(320)), model.ask, { model: () => "a/128k" });
  const { id, state } = await run(analysis);
  expect(state).toBe("paused");
  refused = false;
  const next = await analysis.preview(id, "resume");
  expect(next).toMatchObject({ notes: 0, needsYes: false });
  const combined = model.of("combine").reduce((sum, r) => sum + billed(r).cost!, 0);
  expect(next.estimatedCost).toBeLessThan(combined / 2);
  await analysis.proceed(id, next);
  expect((await settled(analysis, id)).state).toBe("done");
});

test("a tab that closes while condensing keeps the finished pieces, and what they cost", async () => {
  const fake = notesEngine(longNotes(320));
  let paid = 0;
  const stuck = scriptedModel((req) => {
    if (req.task === "combine" && stuck.of("combine").length > 1) return new Promise<never>(() => {});
    const answer = billed(req);
    paid += answer.cost!;
    return answer;
  });
  const before = open(fake, stuck.ask, { model: () => "a/128k" });
  const id = await before.start(await before.plan("Q?", everything));
  await vi.waitFor(() => expect(stuck.of("combine").length).toBeGreaterThan(1), { timeout: 8000 });
  await vi.waitFor(async () => expect((await getReport(id))!.cost).toBeCloseTo(paid, 8), { timeout: 4000 });
  locks.closeTab();
  await later();

  const model = scriptedModel(billed);
  const after = open(fake, model.ask, { model: () => "a/128k" });
  const next = await after.preview(id, "resume");
  expect(next).toMatchObject({ notes: 0, needsYes: false }); // the same model, and money already agreed to
  await after.proceed(id, next);
  expect((await settled(after, id)).state).toBe("done");
  expect(model.of("read")).toHaveLength(0);
  expect(model.of("combine").map((r) => r.prompt.slice(0, 200))).not.toContain(stuck.of("combine")[0].prompt.slice(0, 200));
});

// ---- one note, or one answer, that costs more than expected -----------------

/** Agrees again each time the run stops itself. Returns how often that was needed. */
async function keepAgreeing(analysis: ReturnType<typeof open>, id: string) {
  for (let times = 0; times < 20; times++) {
    if ((await settled(analysis, id)).state === "done") return times;
    await go(analysis, id, "resume");
  }
  throw new Error("It never got done.");
}

test("a huge note that stops at the limit goes on where it was", async () => {
  const lines = Array.from({ length: 6000 }, (_, i) => (i % 400 ? `Line ${i} of a long story that goes on` : `Decision: number ${i}`));
  const model = scriptedModel((req) => ({ ...billed(req), ...(req.task === "read" && { cost: 0.01 }) }));
  const analysis = open(notesEngine({ "huge.md": lines.join("\n") }), model.ask, { model: () => "a/32k" });
  const plan = await analysis.plan("Q?", everything);
  const id = await analysis.start(plan);
  await settled(analysis, id);
  expect((await analysis.preview(id, "resume")).tokens).toBeLessThan(plan.tokens * 0.9); // what is read already isn't counted again
  expect(await keepAgreeing(analysis, id)).toBeGreaterThan(0);
  const parts = model.of("read").map((r) => /part (\d+) of/.exec(r.prompt)![1]);
  expect(parts.length).toBeGreaterThan(3);
  expect(new Set(parts).size).toBe(parts.length);
  expect((await getReport(id))!.notes[0].findings).toHaveLength(15);
});

test("a huge note that changes in between is read from the start", async () => {
  const text = (last: string) => [...Array.from({ length: 4000 }, (_, i) => `Line ${i} of a long story that goes on`), last].join("\n");
  const fake = notesEngine({ "huge.md": text("Decision: one") });
  const model = scriptedModel((req) => ({ ...billed(req), ...(model.requests.length === 1 && { cost: 1 }) }));
  const analysis = open(fake, model.ask, { model: () => "a/32k" });
  const { id } = await run(analysis);
  fake.write("huge.md", text("Decision: two"));
  await go(analysis, id, "resume");
  expect((await settled(analysis, id)).notes[0].findings.map((f) => f.quote)).toEqual(["Decision: two"]);
  expect(model.of("read").map((r) => /part (\d+) of/.exec(r.prompt)![1]).slice(0, 2)).toEqual(["1", "1"]);
});

test("an answer that can't be used is paid for once, however often the run stops", async () => {
  const model = scriptedModel((req) => ({ ...reply(req.task === "read" ? "I think it is about paint." : "No numbers."), cost: 1 }));
  const analysis = open(notesEngine(decisions(1)), model.ask, { model: () => "a/dear" });
  const id = await analysis.start(await analysis.plan("Q?", everything));
  await settled(analysis, id);
  await go(analysis, id, "resume");
  const report = await settled(analysis, id);
  expect(model.requests).toHaveLength(2);
  expect(report.notes[0]).toMatchObject({ status: "failed" });
});

test("a report without citations is asked for once more, not from the start each time", async () => {
  const model = scriptedModel((req) => (req.task === "read" ? billed(req) : { ...reply("No numbers."), cost: 1 }));
  const analysis = open(notesEngine(decisions(2)), model.ask, { model: () => "a/dear" });
  const id = await analysis.start(await analysis.plan("Q?", everything));
  expect(await keepAgreeing(analysis, id)).toBe(1);
  expect(model.of("write")).toHaveLength(2);
  expect((await getReport(id))!.markdown).toContain("(Log/001.md:3)");
});

test("no more than four requests are out at once, whatever they are for", async () => {
  const model = scriptedModel(billed);
  await run(open(notesEngine(longNotes(500)), model.ask, { model: () => "a/32k" }));
  expect(model.of("combine").length).toBeGreaterThan(8);
  expect(model.seen.most).toBe(4);
});

test("a run that crosses the limit with its last request is finished, not stopped", async () => {
  const model = scriptedModel((req) => ({ ...billed(req), ...(req.task === "write" && { cost: 1 }) }));
  expect(await run(open(notesEngine(decisions(3)), model.ask, { model: () => "a/dear" }))).toMatchObject({ state: "done" });
  const nothing = scriptedModel(() => ({ ...reply(findings()), cost: 1 }));
  expect(await run(open(notesEngine(decisions(1)), nothing.ask, { model: () => "a/dear" }))).toMatchObject({ state: "done" });
});

// ---- answers that never finish ----------------------------------------------

const cents = (req: AskRequest, text = "") => atListPrice(req, reply(text)).cost!;
const total = (costs: number[]) => costs.reduce((a, b) => a + b, 0);

test("a report whose writing falls silent is paid for once, and going on asks first", async () => {
  // 90 quiet seconds pass in a fifth of a second
  const { setTimeout: real } = globalThis;
  vi.stubGlobal("setTimeout", (work: () => void, ms = 0) => real(work, ms > 1000 ? ms / 450 : ms));
  const sent: AskRequest[] = [];
  let silent = true;
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const { messages, max_tokens } = await bodyOf(init);
    const [system, prompt] = messages.map((m: { content: string | { text: string }[] }) => (typeof m.content === "string" ? m.content : m.content[0].text));
    const task = system.startsWith("You write") ? "write" : "read";
    const req: AskRequest = { task, model: "a/dear", system, prompt, maxTokens: max_tokens, signal: init.signal! };
    sent.push(req);
    const { text, input, output, cost } = billed(req);
    const line = (choice: object, usage?: object) => `data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: {}, ...choice }], usage })}\n\n`;
    return new Response(
      new ReadableStream({
        start(controller) {
          const send = (s: string) => controller.enqueue(new TextEncoder().encode(s));
          init.signal!.addEventListener("abort", () => controller.error(init.signal!.reason));
          if (task === "write" && silent) return send(line({ delta: { content: "It all began" } }));
          send(line({ delta: { content: text } }) + line({ finish_reason: "stop" }, { prompt_tokens: input, completion_tokens: output, total_tokens: 1, cost }));
          controller.close();
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  });
  const analysis = open(notesEngine(decisions(3)), openRouterAsk({ allowTraining: () => false }), { model: () => "a/dear" });
  const stopped = await run(analysis);
  const writes = () => sent.filter((r) => r.task === "write");
  expect(stopped).toMatchObject({ state: "paused", error: "a/dear took too long to answer." });
  expect(writes()).toHaveLength(1);
  const paid = total(sent.map((r) => (r.task === "read" ? billed(r).cost! : cents(r, "It all began"))));
  expect(stopped.cost).toBeCloseTo(paid, 8);

  const next = await analysis.preview(stopped.id, "resume");
  expect(next).toMatchObject({ notes: 0, needsYes: true });
  expect(next.estimatedCost).toBeGreaterThan(0);
  await expect(analysis.proceed(stopped.id, { ...next, needsYes: false })).rejects.toThrow(/changed in the meantime/);
  expect(writes()).toHaveLength(1);
  silent = false;
  await analysis.proceed(stopped.id, next);
  const report = await settled(analysis, stopped.id);
  expect(report).toMatchObject({ state: "done" });
  expect(report.error).toBeUndefined();
  expect(report.cost).toBeCloseTo(paid + billed(writes()[1]).cost!, 8);
});

test.each([["given up on", gaveUp], ["broken off", brokeOff]])("condensing that was %s isn't repeated without a yes either", async (_, fail) => {
  let broken = true;
  const model = scriptedModel((req) => {
    if (broken && req === model.of("combine")[1]) throw fail("- Some");
    return billed(req);
  });
  const analysis = open(notesEngine(longNotes(320)), model.ask, { model: () => "a/128k" });
  const stopped = await run(analysis);
  expect(stopped.state).toBe("paused");
  expect(stopped.error).toBeTruthy();
  const unmarked = () => model.of("combine").map((r) => r.prompt.replace(/findings-\w+/g, ""));
  expect(new Set(unmarked()).size).toBe(unmarked().length);
  const lost = model.of("combine")[1];
  const paid = total(model.requests.map((r) => (r === lost ? cents(r, "- Some") : billed(r).cost!)));
  expect(stopped.cost).toBeCloseTo(paid, 8);
  broken = false;
  expect(await analysis.preview(stopped.id, "resume")).toMatchObject({ needsYes: true });
  await go(analysis, stopped.id, "resume");
  expect((await settled(analysis, stopped.id)).state).toBe("done");
  expect(unmarked().filter((p) => p === lost.prompt.replace(/findings-\w+/g, ""))).toHaveLength(2);
});

test("notes whose reading breaks off are read again, and each time counts, up to the limit", async () => {
  const bills: number[] = [];
  let quiet = 2;
  const model = scriptedModel((req) => {
    if (pathIn(req) === "Log/001.md" && quiet-- > 0) {
      bills.push(cents(req, "Hm"));
      throw gaveUp("Hm");
    }
    const answer = billed(req);
    bills.push(answer.cost!);
    return answer;
  });
  const report = await run(open(notesEngine(longNotes(12)), model.ask, { model: () => "a/dear" }));
  expect(report.state).toBe("done");
  expect(readCount(report)).toBe(12);
  expect(waits).toHaveLength(2);
  expect(bills).toHaveLength(12 + 2 + 1);
  expect(report.cost).toBeCloseTo(total(bills), 8);

  const never = scriptedModel((req) => {
    throw brokeOff("word ".repeat(req.maxTokens / 2));
  });
  const stopped = await run(open(notesEngine(longNotes(12)), never.ask, { model: () => "a/dear" }));
  expect(stopped.state).toBe("over-budget");
  expect(stopped.cost).toBeCloseTo(total(never.requests.map((r) => cents(r, "word ".repeat(r.maxTokens / 2)))), 8);
});

test("a report that falls silent after a pause counts too, and going on asks first", async () => {
  let giveUp = () => {};
  const model = scriptedModel((req) =>
    req.task === "read" ? billed(req) : new Promise<never>((_, reject) => (giveUp = () => reject(gaveUp("It all")))),
  );
  const analysis = open(notesEngine(decisions(2)), model.ask, { model: () => "a/dear" });
  const id = await analysis.start(await analysis.plan("Q?", everything));
  await vi.waitFor(() => expect(model.of("write")).toHaveLength(1));
  await analysis.pause(id);
  const { cost } = await when(analysis, id, (r) => r.state === "paused");
  expect((await analysis.preview(id, "resume")).needsYes).toBe(false);
  giveUp();
  const report = await settled(analysis, id);
  expect(report.cost).toBeCloseTo(cost + cents(model.of("write")[0], "It all"), 8);
  expect(await analysis.preview(id, "resume")).toMatchObject({ notes: 0, needsYes: true });
});
