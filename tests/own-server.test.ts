/** What askvault's own server says is told in its words, wherever a model is asked. OpenRouter's errors keep their own. */

import { APICallError } from "ai";
import { afterEach, expect, test, vi } from "vitest";
import { fetchCompanies } from "@/app/lib/companies";
import { openRouterAsk, problemWith } from "@/lib/analysis/ask";
import { explainError, settingsFor, worthAnotherTry } from "@/lib/errors";
import { problemIn, serverProblem } from "@/lib/problem";
import { ServerProblem } from "@/lib/remote";
import { searchWeb } from "@/lib/web-search";
import { ask, script, user } from "./fake-chat";

/* eslint-disable @typescript-eslint/no-explicit-any */
afterEach(() => vi.unstubAllGlobals());

const from = (code: string, message: string, statusCode: number) =>
  new APICallError({ message: "Bad", url: "/api/openrouter/chat/completions", requestBodyValues: {}, statusCode, responseBody: JSON.stringify({ code, message }) });
const NO_KEY = "Add your OpenRouter key first.";

test("a problem of the server is told apart from one it passes on", () => {
  expect(problemIn({ code: "no-key", message: NO_KEY })).toEqual({ code: "no-key", message: NO_KEY });
  for (const other of [null, "x", {}, { code: "no-key" }, { code: 401, message: "x" }, { code: "toString", message: "x" }, { error: { code: 401, message: "User not found." } }]) expect(problemIn(other)).toBeNull();
  expect(serverProblem(from("no-key", NO_KEY, 409))).toMatchObject({ code: "no-key" });
  expect(serverProblem(new ServerProblem("offline", "No connection."))).toMatchObject({ code: "offline" });
  expect(serverProblem(new TypeError("Failed to fetch"))).toBeNull();
});

test.each([
  ["no-key", 409, "key", false, "halt"],
  ["signed-out", 401, undefined, false, "halt"],
  ["too-large", 413, undefined, false, "note"],
  ["too-often", 429, undefined, true, "busy"],
  ["failed", 500, undefined, true, "flaky"],
])("%s is told in the server's words", (code, status, settings, again, kind) => {
  const err = from(code, "In plain words.", status);
  expect(explainError(err, "a/b")).toBe("In plain words.");
  expect(settingsFor(err, "a/b")).toBe(settings);
  expect(worthAnotherTry(err)).toBe(again);
  expect(problemWith(err, "a/b")).toMatchObject({ kind, message: "In plain words.", model: false });
});

test("a chat and a reading ask askvault's server, without a key, and pass on what it says", async () => {
  script({});
  const asked: { url: string; headers: Headers }[] = [];
  const list = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url).includes("/chat/completions")) return list(url, init);
    asked.push({ url: String(url), headers: new Headers(init.headers) });
    return Response.json({ code: "no-key", message: NO_KEY }, { status: 409 });
  });
  let shown = "";
  await ask([user("1", "q")], { onError: (err) => (shown = explainError(err, "small/model")) });
  expect(shown).toBe(NO_KEY);
  const err = await openRouterAsk({ allowTraining: () => false })({ task: "read", model: "a/b", system: "s", prompt: "p", maxTokens: 5, signal: new AbortController().signal }).catch((e) => e);
  expect(problemWith(err, "a/b")).toMatchObject({ kind: "halt", message: NO_KEY });
  expect(asked).toHaveLength(2);
  for (const { url, headers } of asked) {
    expect(url).toBe("/api/openrouter/chat/completions");
    expect(headers.has("authorization")).toBe(false);
  }
});

test("a web search says it too, and asks no other model", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    asked.push(String(url));
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    return Response.json({ code: "no-key", message: NO_KEY }, { status: 409 });
  });
  await expect(searchWeb("tides", { model: "small/model", allowTraining: false })).rejects.toThrow(`${NO_KEY} Nothing was searched.`);
  expect(asked).toEqual(["/api/openrouter/responses"]);
});

test("the companies behind a model come from askvault's server", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: any) => {
    asked.push(String(url));
    return Response.json({ data: { endpoints: [{ tag: "deepinfra/fp32", provider_name: "DeepInfra" }] } });
  });
  expect(await fetchCompanies("baai/bge-m3")).toEqual([{ slug: "deepinfra", name: "DeepInfra" }]);
  expect(asked).toEqual(["/api/models/baai/bge-m3"]);
});
