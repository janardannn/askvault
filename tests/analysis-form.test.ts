import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openRouterAsk, type AskRequest } from "@/lib/analysis/ask";
import {
  atListPrice, careful, decisions, freshStart, notesEngine, open, readCount, run, scriptedModel, waits,
} from "./analysis-fakes";
import { bodyOf } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
let strict = "";
let made = 0;
beforeEach(async () => {
  strict = `a/form-${made++}`; // what a model refused is remembered
  await freshStart({ id: strict, prompt: "0.000003", completion: "0.000015", fixedForm: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** OpenRouter with a careful model behind it. `refuse` may turn a request down first. */
function openRouter(refuse: (body: any) => boolean, dress = (text: string) => text, status = 400) {
  const refused: any[] = [];
  const answered: { body: any; cost: number }[] = [];
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const body = await bodyOf(init);
    if (refuse(body)) {
      refused.push(body);
      return Response.json({ error: { code: status, message: "Invalid schema for response_format" } }, { status });
    }
    const [system, prompt] = body.messages.map((m: any) => (typeof m.content === "string" ? m.content : m.content[0].text));
    const task = system.startsWith("You write") ? "write" : "read";
    const req: AskRequest = { task, model: strict, system, prompt, maxTokens: body.max_tokens, signal: init.signal! };
    const { text, input, output, cost } = atListPrice(req, careful(req));
    answered.push({ body, cost: cost! });
    const lines = [
      { id: "x", choices: [{ index: 0, delta: { content: task === "read" ? dress(text) : text } }] },
      { id: "x", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: input, completion_tokens: output, total_tokens: 1, cost } },
    ];
    return new Response(lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
  });
  return { refused, answered };
}
const ask = () => openRouterAsk({ allowTraining: () => false });
const total = (answered: { cost: number }[]) => answered.reduce((sum, a) => sum + a.cost, 0);

test("findings are asked for in a fixed form, and the report as plain text", async () => {
  const model = scriptedModel();
  await run(open(notesEngine(decisions(2)), model.ask, { model: () => strict }));
  const finding = { type: "object", properties: { claim: { type: "string" }, quote: { type: "string" } }, required: ["claim", "quote"], additionalProperties: false };
  for (const { schema, system } of model.of("read")) {
    expect(schema).toEqual({ type: "object", properties: { findings: { type: "array", items: finding } }, required: ["findings"], additionalProperties: false });
    expect(system).toContain('{"findings": [{"claim": "...", "quote": "..."}]}'); // not every provider keeps to a schema
  }
  expect(model.of("write").map((r) => r.schema)).toEqual([undefined]);
});

test("a model that refuses the form is asked again without it, at no cost and without waiting", async () => {
  const { refused, answered } = openRouter((body) => !!body.response_format);
  const report = await run(open(notesEngine(decisions(12)), ask(), { model: () => strict }));
  expect(report).toMatchObject({ state: "done", error: undefined });
  expect(readCount(report)).toBe(12);
  expect(answered).toHaveLength(12 + 1);
  expect(refused.length).toBeGreaterThan(0);
  expect(refused.length).toBeLessThanOrEqual(4); // the ones that were on their way already
  expect(waits).toEqual([]);
  expect(report.cost).toBeCloseTo(total(answered), 8);
});

test("a provider that breaks down over the form gets a last try without it", async () => {
  const { refused, answered } = openRouter((body) => !!body.response_format, undefined, 500);
  const report = await run(open(notesEngine(decisions(3)), ask(), { model: () => strict }));
  expect(report).toMatchObject({ state: "done" });
  expect(readCount(report)).toBe(3);
  expect(refused).toHaveLength(2 * 3);
  expect(answered).toHaveLength(3 + 1);
});

test("an answer that doesn't keep to the form is read as before", async () => {
  const { answered } = openRouter(() => false, (text) => `<think>Hm, {"findings": []}?</think>Here you go:\n\`\`\`json\n${text}\n\`\`\``);
  const report = await run(open(notesEngine(decisions(3)), ask(), { model: () => strict }));
  expect(answered.filter((a) => a.body.response_format)).toHaveLength(3);
  expect(report.notes.map((n) => n.findings.length)).toEqual([1, 1, 1]);
});

test("a folder left out just after a refusal isn't sent the second time", async () => {
  const fake = notesEngine({ "Private/diary.md": "Decision: ZANZIBAR is the word", "Work/a.md": "Decision: pricing goes up in May" });
  // both notes are read at the same time, in no fixed order
  const { refused, answered } = openRouter((body) => {
    if (!body.response_format || !JSON.stringify(body).includes("ZANZIBAR")) return false;
    fake.leftOut = ["Private"];
    return true;
  });
  const report = await run(open(fake, ask(), { model: () => strict }));
  expect(refused).toHaveLength(1);
  expect(JSON.stringify(answered)).not.toContain("ZANZIBAR");
  expect(report).toMatchObject({ state: "done", leftOut: 1 });
});
