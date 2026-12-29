import { afterEach, expect, test, vi } from "vitest";
import type { AskRequest } from "@/lib/analysis/ask";
import { getReport } from "@/lib/reports";
import { atListPrice, everything, findings, freshStart, later, noteIn, notesEngine, open, reply, scriptedModel, settled, when } from "./analysis-fakes";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The same numbers on every run, so a failure can be repeated. */
function dice(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, pick: <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)], upTo: (n: number) => Math.ceil(next() * n) };
}
const unmarked = (req: AskRequest) => req.prompt.replace(/(note|findings)-\w{8}/g, "$1");

test.each(Array.from({ length: 24 }, (_, i) => i + 1))("whatever happens on the way, nothing is paid for twice and it gets done (%i)", async (seed) => {
  const { chance, pick, upTo } = dice(seed);
  const context = pick([8000, 32_000, 128_000]);
  const locks = await freshStart({ id: "a/m", context, prompt: "0.0000001", completion: "0.0000004" });
  const wordy = pick([1, 1, 2, 6]);
  const sloppy = pick([0, 0, 0.2]);
  const notes = Object.fromEntries(
    Array.from({ length: upTo(pick([3, 40, 150])) }, (_, i) => {
      const lines = Array.from({ length: upTo(pick([2, 20, chance(0.1) ? 1500 : 5])) }, (_, l) =>
        chance(0.4) ? `Decision: number ${i}-${l} was made ${"for a good reason ".repeat(upTo(8))}` : `Line ${i}-${l} of ${"some rambling text ".repeat(upTo(12))}`);
      return [`Log/${String(i).padStart(3, "0")}.md`, lines.join("\n")];
    }),
  );
  const fake = notesEngine(notes);
  const paid: string[] = [];
  const model = scriptedModel((req) => {
    paid.push(unmarked(req));
    let text: string;
    if (req.task === "read") {
      const lines = noteIn(req).split("\n").filter((l) => l.startsWith("Decision:"));
      text = chance(sloppy) ? "Let me think about this. ".repeat(upTo(200)) : findings(...lines.map((quote) => ({ claim: `It was decided ${"to go on ".repeat(wordy)}`, quote })));
    } else {
      const numbers = [...new Set([...req.prompt.matchAll(/\[(\d+)\]/g)].map((m) => m[1]))];
      text = chance(sloppy) ? "I would rather not say where this comes from. ".repeat(upTo(100)) : numbers.map((n) => `- Decided ${"and done ".repeat(wordy)}[${n}]`).join("\n");
    }
    return atListPrice(req, reply(text));
  });

  /** Once closed, a tab gets no more answers, from the model or from the folder. */
  const openTab = () => {
    let closed = false;
    const alive = <A extends unknown[], T>(fn: (...args: A) => Promise<T>) => (...args: A) => (closed ? new Promise<never>(() => {}) : fn(...args));
    const engine = { ...fake.engine, readNote: alive(fake.engine.readNote), sync: alive(fake.engine.sync) };
    const analysis = open({ ...fake, engine }, alive(model.ask), { model: () => "a/m" });
    return { analysis, close: () => void (closed = true) };
  };
  let tab = openTab();
  let { analysis } = tab;
  const plan = await analysis.plan("What was decided?", everything);
  const id = await analysis.start(plan);
  let agreed = plan.estimatedCost! * 1.25;
  const dearest = () => Math.max(...model.requests.map((r) => atListPrice(r, reply("x".repeat(r.maxTokens * 4))).cost!), 0);

  for (let turn = 0; ; turn++) {
    expect(turn, "turns").toBeLessThan(60);
    const trouble = turn < 8 ? pick(["none", "pause", "close"] as const) : "none";
    if (trouble !== "none") {
      const seen = model.requests.length + upTo(12);
      await when(analysis, id, (r) => r.state !== "running" || model.requests.length >= seen);
      if (trouble === "pause") await analysis.pause(id);
      else {
        // what is out when a tab closes is lost, so let the answers that are in be saved first
        tab.close();
        for (let last = -1; last !== (last = (await getReport(id))!.updatedAt); ) await new Promise((r) => setTimeout(r, 25));
        locks.closeTab();
        await later();
        tab = openTab();
        analysis = tab.analysis;
      }
    }
    const report = await settled(analysis, id);
    expect(report.cost).toBeLessThanOrEqual(agreed + 4 * dearest());
    if (report.state === "done") break;
    expect(["paused", "over-budget"]).toContain(report.state);
    const next = await analysis.preview(id, "resume");
    if (report.state === "over-budget") expect(next.needsYes).toBe(true);
    if (next.needsYes) agreed = report.cost + next.estimatedCost! * 1.25;
    await analysis.proceed(id, next);
  }
  expect(new Set(paid).size).toBe(paid.length);
  expect((await getReport(id))!.notes.every((n) => n.status !== "waiting")).toBe(true);
}, 20_000);
