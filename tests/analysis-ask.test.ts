import { afterEach, expect, test, vi } from "vitest";
import { openRouterAsk, problemWith } from "@/lib/analysis/ask";
import { httpError } from "./analysis-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */
afterEach(() => {
  vi.unstubAllGlobals();
});

const request = { task: "read" as const, model: "a/b", system: "S", prompt: "P", maxTokens: 500, signal: new AbortController().signal };
function answering(body: object, status = 200) {
  const sent: any[] = [];
  vi.stubGlobal("fetch", async (_url: unknown, init: any) => {
    sent.push({ headers: new Headers(init.headers), body: JSON.parse(init.body) });
    return Response.json(body, { status });
  });
  return sent;
}
const completion = (usage: object, finish = "stop") => ({
  id: "x", model: "a/b", choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, finish_reason: finish }], usage,
});

test("providers that may train on notes are refused unless that was allowed", async () => {
  const sent = answering(completion({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, cost: 0.004 }));
  let allowed = false;
  const ask = openRouterAsk({ getApiKey: () => "key-for-tests", allowTraining: () => allowed });
  expect(await ask(request)).toEqual({ text: "Hi", input: 10, output: 2, cost: 0.004, truncated: false });
  expect(sent[0].body.provider).toEqual({ data_collection: "deny" });
  expect(sent[0].body.usage).toEqual({ include: true });
  expect(sent[0].body.max_tokens).toBe(500);
  expect(sent[0].headers.get("authorization")).toBe("Bearer key-for-tests");
  allowed = true;
  await ask(request);
  expect(sent[1].body.provider).toEqual({ data_collection: "allow" });
});

test("a missing cost stays unknown, and a cut-off answer is noticed", async () => {
  answering(completion({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }, "length"));
  const got = await openRouterAsk({ getApiKey: () => "k", allowTraining: () => false })(request);
  expect(got).toMatchObject({ cost: null, truncated: true });
});

test("an error from OpenRouter arrives with its status, without silent retries", async () => {
  const sent = answering({ error: { message: "Insufficient credits", code: 402 } }, 402);
  const err = await openRouterAsk({ getApiKey: () => "k", allowTraining: () => false })(request).catch((e) => e);
  expect(problemWith(err, "a/b").kind).toBe("halt");
  expect(sent).toHaveLength(1);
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
