import { afterEach, expect, test, vi } from "vitest";
import { FormRefused, openRouterAsk, problemWith, Unfinished, type AskRequest } from "@/lib/analysis/ask";
import { tokensOf } from "@/lib/analysis/plan";
import { httpError, loadModels } from "./analysis-fakes";
import { bodyOf } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const request = { task: "read" as const, model: "a/b", system: "Be brief.", prompt: "What is up?", maxTokens: 500, signal: new AbortController().signal };
const ask = openRouterAsk({ allowTraining: () => false });
const failure = (going: Promise<unknown>) => going.then(() => expect.fail("It should have failed."), (err) => err);

const said = (content: string) => ({ id: "x", model: "a/b", choices: [{ index: 0, delta: { role: "assistant", content } }] });
const thought = (reasoning: string) => ({ id: "x", model: "a/b", choices: [{ index: 0, delta: { role: "assistant", content: "", reasoning } }] });
const end = (usage?: object, finish_reason = "stop") => ({ id: "x", model: "a/b", choices: [{ index: 0, delta: {}, finish_reason }], usage });

type Step = object | Error | { wait: number };
/** Answers piece by piece, as OpenRouter does. An Error breaks the connection, and a request that is cut off stops as it does in Chrome. */
function streaming(steps: Step[]) {
  const sent: { url: string; headers: Headers; body: any; signal: AbortSignal }[] = [];
  vi.stubGlobal("fetch", async (url: unknown, init: any) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: await bodyOf(init), signal: init.signal });
    const body = new ReadableStream({
      async start(controller) {
        init.signal.addEventListener("abort", () => controller.error(init.signal.reason));
        const send = (text: string) => init.signal.aborted || controller.enqueue(new TextEncoder().encode(text));
        send(": OPENROUTER PROCESSING\n\n");
        for (const step of steps) {
          if ("wait" in step) await new Promise((r) => setTimeout(r, step.wait));
          else if (step instanceof Error) return controller.error(step);
          else if ("raw" in step) send(step.raw as string);
          else send(`data: ${JSON.stringify(step)}\n\n`);
        }
        if (init.signal.aborted) return;
        controller.close();
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  return sent;
}
const refusing = (status: number, message: string, headers = {}) => {
  const seen = { requests: 0 };
  vi.stubGlobal("fetch", async () => (seen.requests++, Response.json({ error: { message, code: status } }, { status, headers })));
  return seen;
};

test("providers that may train on notes are refused unless that was allowed", async () => {
  const sent = streaming([said("Hi"), end({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, cost: 0.004 })]);
  let allowed = false;
  const ask = openRouterAsk({ allowTraining: () => allowed });
  expect(await ask(request)).toEqual({ text: "Hi", input: 10, output: 2, cost: 0.004, truncated: false });
  expect(sent[0].body.provider).toEqual({ data_collection: "deny" });
  expect(sent[0].body.usage).toEqual({ include: true });
  expect(sent[0].body.max_tokens).toBe(500);
  expect(sent[0].url).toBe("/api/openrouter/chat/completions"); // askvault's own server, which has the key
  expect(sent[0].headers.has("authorization")).toBe(false);
  allowed = true;
  await ask(request);
  expect(sent[1].body.provider).toEqual({ data_collection: "allow" });
});

test("a missing cost stays unknown, and a cut-off answer is noticed", async () => {
  streaming([said("Hi"), end({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }, "length")]);
  expect(await ask(request)).toMatchObject({ cost: null, truncated: true });
});

// ---- slow answers -----------------------------------------------------------

test("a slow but steady answer is waited for, however long it takes", async () => {
  vi.useFakeTimers();
  const pieces = Array.from({ length: 20 }, (_, i) => [{ wait: 80_000 }, i < 10 ? thought("Hm. ") : said(`${i} `)]).flat();
  const sent = streaming([...pieces, { wait: 80_000 }, end({ prompt_tokens: 10, completion_tokens: 40, total_tokens: 50, cost: 0.01 })]);
  const going = ask(request);
  await vi.advanceTimersByTimeAsync(21 * 80_000);
  expect(await going).toEqual({ text: "10 11 12 13 14 15 16 17 18 19 ", input: 10, output: 40, cost: 0.01, truncated: false });
  expect(sent[0].body.stream).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test.each<[string, Step[], string]>([
  ["never starts", [], ""],
  ["stops halfway", [thought("Let me see. "), said("It went"), { wait: 60_000 }, said(" up")], "Let me see. It went up"],
])("an answer that %s is given up on after 90 quiet seconds, and what arrived is counted", async (_, steps, arrived) => {
  vi.useFakeTimers();
  const sent = streaming([...steps, { wait: 1e9 }]);
  const going = failure(ask(request));
  const talking = steps.length ? 60_000 : 0;
  await vi.advanceTimersByTimeAsync(talking + 89_000);
  expect(sent[0].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(sent[0].signal.aborted).toBe(true); // so that nobody goes on writing it
  const err = await going;
  expect(err).toBeInstanceOf(Unfinished);
  expect(err.reply).toMatchObject({ output: tokensOf(arrived), cost: null });
  expect(problemWith(err.cause, "a/b")).toMatchObject({ kind: "flaky", message: "b took too long to answer." });
});

const working = { raw: ": OPENROUTER PROCESSING\n\n" };

test("a model that thinks without showing it is waited for, as long as OpenRouter says it is working", async () => {
  vi.useFakeTimers();
  const quiet = Array.from({ length: 16 }, () => [working, { wait: 30_000 }]).flat();
  streaming([...quiet, said("Here you are."), end({ prompt_tokens: 10, completion_tokens: 4, total_tokens: 14, cost: 0.01 })]);
  const going = ask(request);
  await vi.advanceTimersByTimeAsync(8 * 60_000);
  expect((await going).text).toBe("Here you are.");
  expect(vi.getTimerCount()).toBe(0);
});

test("but not for ever", async () => {
  vi.useFakeTimers();
  const sent = streaming([thought("Hm."), ...Array.from({ length: 60 }, () => [{ wait: 30_000 }, working]).flat()]);
  const going = failure(ask(request));
  await vi.advanceTimersByTimeAsync(9.9 * 60_000);
  expect(sent[0].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sent[0].signal.aborted).toBe(true);
  const err = await going;
  expect(err).toBeInstanceOf(Unfinished);
  expect(problemWith(err.cause, "a/b").message).toBe("b took too long to answer.");
  expect(vi.getTimerCount()).toBe(1); // only the made-up OpenRouter is still waiting
});

test("a request that gets no response at all is given up on too", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", (_url: unknown, { signal }: any) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  const going = failure(ask(request));
  await vi.advanceTimersByTimeAsync(91_000);
  expect(await going).toBeInstanceOf(Unfinished);
});

// ---- answers that break -----------------------------------------------------

test.each<[string, Step[], string]>([
  ["the connection breaks", [{ wait: 1 }, new TypeError("network error")], "busy"],
  ["the connection just ends", [], "flaky"],
  ["the provider fails", [{ id: "x", error: { code: 502, message: "Provider disconnected" }, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] }], "flaky"],
  ["the provider fails without a number", [{ id: "x", error: { code: "server_error", message: "Provider disconnected" }, choices: [] }], "flaky"],
  ["the provider only says it ended in an error", [end(undefined, "error")], "flaky"],
  ["the provider is too busy to go on", [{ error: { code: 429, message: "Rate limited" } }], "busy"],
])("when %s halfway, that is a failure and not a short answer", async (_, how, kind) => {
  const sent = streaming([said("It went up in May, and"), ...how]);
  const err = await failure(ask(request));
  expect(err).toBeInstanceOf(Unfinished);
  expect(err.reply.output).toBe(tokensOf("It went up in May, and"));
  expect(problemWith(err.cause, "a/b").kind).toBe(kind);
  expect(sent).toHaveLength(1);
  expect(sent[0].signal.aborted).toBe(true);
});

test("what OpenRouter says a broken answer cost is used", async () => {
  streaming([said("It went"), end({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, cost: 0.004 }, "error")]);
  expect((await failure(ask(request))).reply).toMatchObject({ input: 10, output: 2, cost: 0.004 });
});

test("a request that never got through costs nothing", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  const err = await failure(ask(request));
  expect(err).not.toBeInstanceOf(Unfinished);
  expect(problemWith(err, "a/b").kind).toBe("busy");
});

test("an error from OpenRouter arrives with its status, text and headers, without silent retries", async () => {
  const seen = refusing(402, "Insufficient credits");
  const err = await failure(ask(request));
  expect(err).not.toBeInstanceOf(Unfinished); // refused, so there is nothing to pay for
  expect(problemWith(err, "a/b")).toMatchObject({ kind: "halt", message: expect.stringContaining("credit has run out") });
  expect(seen.requests).toBe(1);

  refusing(429, "Rate limit exceeded", { "retry-after": "7" });
  expect(problemWith(await failure(ask(request)), "a/b")).toMatchObject({ kind: "busy", wait: 7000 });
  refusing(429, "Rate limit exceeded: free-models-per-day");
  expect(problemWith(await failure(ask(request)), "a/b").kind).toBe("halt");
  refusing(404, "No endpoints found matching your data policy");
  expect(problemWith(await failure(ask(request)), "a/b")).toMatchObject({ kind: "halt", model: true, message: expect.stringContaining("train") });
});

test("problems are told apart", () => {
  const kind = (status: number, message: string) => problemWith(httpError(status, message), "a/b").kind;
  expect(kind(401, "No auth credentials found")).toBe("halt");
  expect(kind(402, "Insufficient credits")).toBe("halt");
  expect(kind(403, "Key limit exceeded (total limit)")).toBe("halt");
  expect(kind(404, "No endpoints found matching your data policy")).toBe("halt");
  expect(kind(404, "No endpoints found for a/b")).toBe("halt");
  expect(kind(429, "Rate limit exceeded: free-models-per-day")).toBe("halt");
  expect(kind(429, "Rate limit exceeded: free-models-per-min")).toBe("busy");
  expect(kind(502, "Provider returned error")).toBe("flaky");
  expect(kind(400, "maximum context length is 8192 tokens")).toBe("note");
  expect(kind(403, "Input was flagged by moderation")).toBe("note");
  expect(problemWith(new TypeError("Failed to fetch"), "a/b").kind).toBe("busy");
});

test("a problem with the model itself is marked, so another model can be used to continue", () => {
  expect(problemWith(httpError(404, "No endpoints found matching your data policy"), "a/b")).toMatchObject({ kind: "halt", model: true });
  expect(problemWith(httpError(401, "No auth"), "a/b")).toMatchObject({ kind: "halt", model: false });
  // a limit that lifts by itself is no reason to move notes to another company
  expect(problemWith(httpError(429, "Rate limited"), "a/b")).toMatchObject({ kind: "busy", model: false });
});

test("the wait OpenRouter asks for is used", () => {
  expect(problemWith(httpError(429, "Rate limited", { "retry-after": "7" }), "a/b").wait).toBe(7000);
});

// ---- answers in a fixed form ------------------------------------------------

const schema = { type: "object", properties: { findings: { type: "array", items: { type: "string" } } }, required: ["findings"], additionalProperties: false };
let made = 0;
/** What a model refuses is remembered for as long as the app is open, so every test takes a new one. */
async function strictModel(): Promise<AskRequest> {
  const model = `a/strict-${made++}`;
  await loadModels({ id: model, fixedForm: true }, { id: "a/loose" });
  return { ...request, model, schema };
}
const fine = [said('{"findings": []}'), end({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, cost: 0.004 })];

test("a model that can be held to a form is, and the others are asked as before", async () => {
  const strict = await strictModel();
  const sent = streaming(fine);
  expect(await ask(strict)).toEqual({ text: '{"findings": []}', input: 10, output: 2, cost: 0.004, truncated: false });
  await ask({ ...strict, schema: undefined });
  await ask({ ...strict, model: "a/loose" });
  await ask({ ...strict, model: "a/unknown" });
  expect(sent[0].body.response_format).toEqual({ type: "json_schema", json_schema: { name: "answer", strict: true, schema } });
  // asking for providers that support it could leave none that promises not to train
  expect(sent[0].body.provider).toEqual({ data_collection: "deny" });
  for (const { body } of sent.slice(1)) expect(body).not.toHaveProperty("response_format");
});

test("a model is asked to think as little as was asked for, and otherwise as it likes", async () => {
  const sent = streaming(fine);
  await ask({ ...request, effort: "low" });
  await ask(request);
  expect(sent.map((s) => s.body.reasoning)).toEqual([{ effort: "low" }, undefined]);
});

const refusals: [number, string][] = [
  [400, "Invalid schema for response_format 'answer'"],
  [400, "Provider returned error"],
  [404, "No endpoints found that support the requested parameters"],
  [422, "Unprocessable entity"],
];
test.each(refusals)("after a refusal (%i %s) the same model is asked without the form from then on", async (status, message) => {
  const strict = await strictModel();
  refusing(status, message);
  expect(await failure(ask(strict))).toBeInstanceOf(FormRefused);
  const sent = streaming(fine);
  expect((await ask(strict)).text).toBe('{"findings": []}');
  // also after the workspace was opened again
  await openRouterAsk({ allowTraining: () => false })(strict);
  for (const { body } of sent) expect(body).not.toHaveProperty("response_format");

  // refused again without it, so that is what's wrong
  refusing(status, message);
  const err = await failure(ask(strict));
  expect(err).not.toBeInstanceOf(FormRefused);
  expect(err.statusCode).toBe(status);
});

test("a refusal that comes as the first words of the answer counts too, but not one in the middle", async () => {
  const no = { id: "x", error: { code: 400, message: "Invalid schema" }, choices: [] };
  const strict = await strictModel();
  streaming([no]);
  expect(await failure(ask(strict))).toBeInstanceOf(FormRefused);
  const other = await strictModel();
  streaming([said("It went up"), no]);
  expect(await failure(ask(other))).toBeInstanceOf(Unfinished);
});

test.each<[number, string]>([
  [404, "No endpoints found matching your data policy"],
  [400, "Insufficient credits"],
  [400, "Invalid API key"],
  [400, "This endpoint's maximum context length is 8192 tokens"],
  [400, "prompt is too long: 210000 tokens > 200000 maximum"],
  [401, "No auth credentials found"],
  [402, "This request requires more credits"],
  [403, "Input was flagged by moderation"],
  [429, "Rate limit exceeded"],
  [502, "Provider returned error"],
])("a refusal for another reason (%i %s) is reported as it is, and the form stays", async (status, message) => {
  const strict = await strictModel();
  refusing(status, message);
  const err = await failure(ask(strict));
  expect(err.statusCode).toBe(status);
  const sent = streaming(fine);
  await ask(strict);
  expect(sent[0].body.response_format.type).toBe("json_schema");
});

// ---- not paying to keep what is sent once -----------------------------------

test("OpenAI models that charge for keeping a prompt are told not to, and nobody is asked to keep one", async () => {
  const priced = { prompt: "0.000001", completion: "0.000002", storing: "0.00000125" };
  await loadModels(
    { id: "openai/new", ...priced }, { id: "openai/old", ...priced, storing: undefined }, { id: "openai/zero", ...priced, storing: "0" },
    { id: "anthropic/claude", ...priced }, { id: "google/gemini", ...priced }, { id: "qwen/qwen3.6-plus", ...priced }, { id: "other/openai", ...priced },
  );
  const sent = streaming(fine);
  for (const model of ["openai/new", "openai/old", "openai/zero", "openai/unknown", "anthropic/claude", "google/gemini", "qwen/qwen3.6-plus", "other/openai"])
    await ask({ ...request, model });
  for (const { body } of sent.slice(0, 1)) expect(body.prompt_cache_options).toEqual({ mode: "explicit" });
  for (const { body } of sent.slice(1)) expect(body).not.toHaveProperty("prompt_cache_options");
  for (const { body } of sent) {
    expect(JSON.stringify(body)).not.toContain("cache_control");
    expect(body).not.toHaveProperty("session_id");
  }
});
