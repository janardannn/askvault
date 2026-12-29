/** What happens when a model fails, or answers with something nobody can read. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BadAnswer, explainError, rawError, waitFor, worthAnotherTry } from "@/lib/errors";
import { safeLength, writtenCalls } from "@/lib/written-calls";
import { ask, script, sent, user } from "./fake-chat";
import { bodyOf } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
const PAGE = "<!DOCTYPE html>\n<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center></body></html>";
const Q = [user("1", "analyze this writing of mine")];
const words = (content: string, finish_reason: string | null = null, usage?: object) => ({ id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason }], usage });
const usage = (cost: number) => ({ prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cost });
const sse = (...chunks: object[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const says = (text: string, cost = 0.001) => () => sse(...text.split(/(?<=[\s>}])/).map((t) => words(t)), words("", "stop", usage(cost)));
const failure = (code: number, message: string, metadata?: object) => () => Response.json({ error: { code, message, metadata } }, { status: code, headers: { "retry-after-ms": "1" } });
const page = (status: number) => () => new Response(PAGE, { status, headers: { "content-type": "text/html", "retry-after-ms": "1" } });
const breaks = (message: string, code = 502) => ({ id: "x", error: { code, message }, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] });

let shown = "";
let raw: unknown;
let tries: (number | null)[] = [];
let asked: any[] = [];
beforeEach(() => ((shown = ""), (raw = undefined), (tries = []), (asked = [])));
afterEach(() => void vi.useRealTimers());

/** Asks a question that is answered with these, one per request. The last one repeats. */
async function answers(...replies: (() => Response)[]) {
  script({});
  const list = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url?.url ?? url).includes("/chat/completions")) return list(url, init);
    asked.push(await bodyOf(init));
    return replies[Math.min(asked.length, replies.length) - 1]();
  });
  const reply = await ask(Q, { onTry: (n) => tries.push(n), onError: (e) => ((raw = e), (shown = explainError(e, "small/model"))) });
  return { text: (reply?.parts ?? []).map((p: any) => (p.type === "text" ? p.text : "")).join(""), parts: (reply?.parts ?? []) as any[], usage: reply?.metadata?.usage };
}

const HERMES = '<tool_call>\n{"name": "search_notes", "arguments": {"query": "launch"}}\n</tool_call>';
const FORMS = {
  hermes: HERMES,
  "hermes, never closed": '<tool_call>\n{"name": "search_notes", "arguments": {"query": "launch"}}',
  "arguments as a string": '<tool_call>{"name": "search_notes", "arguments": "{\\"query\\": \\"launch\\"}"}</tool_call>',
  qwen: "<tool_call>\n<function=search_notes>\n<parameter=query>\nlaunch\n</parameter>\n<parameter=limit>\n5\n</parameter>\n</function>\n</tool_call>",
  "function without the wrapper": "<function=search_notes>{\"query\": \"launch\"}</function>",
  glm: "<tool_call>search_notes\n<arg_key>query</arg_key>\n<arg_value>launch</arg_value>\n</tool_call>",
  invoke: '<function_calls>\n<invoke name="search_notes">\n<parameter name="query">launch</parameter>\n</invoke>\n</function_calls>',
  "a tag of its own": "<search_notes>\n<query>launch</query>\n</search_notes>",
  mistral: '[TOOL_CALLS]search_notes{"query": "launch"}',
  "mistral, as a list": '[TOOL_CALLS] [{"name": "search_notes", "arguments": {"query": "launch"}}]',
  kimi: '<|tool_calls_section_begin|><|tool_call_begin|>functions.search_notes:0<|tool_call_argument_begin|>{"query": "launch"}<|tool_call_end|><|tool_calls_section_end|>',
  deepseek: '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>search_notes\n```json\n{"query": "launch"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>',
  harmony: '<|channel|>commentary to=functions.search_notes <|constrain|>json<|message|>{"query": "launch"}<|call|>',
  "bare json": '{"name": "search_notes", "parameters": {"query": "launch"}}',
  "json in a code block": '```json\n{"name": "search_notes", "arguments": {"query": "launch"}}\n```',
};

test.each(Object.entries(FORMS))("a tool call written as text is carried out: %s", async (_, form) => {
  const { text, parts } = await answers(says(form), says("You planned a launch in spring."));
  expect(text).toBe("You planned a launch in spring.");
  const call = parts.find((p) => p.type === "tool-search_notes");
  expect(call).toMatchObject({ state: "output-available", input: { query: "launch" } });
  expect(JSON.stringify(call.output)).toContain("Work/Plan.md");
  expect(asked).toHaveLength(2);
  expect(asked[1].messages.at(-1).role).toBe("tool");
  expect(shown).toBe("");
});

test("words before a written call stay, and the markup never shows", async () => {
  const { text } = await answers(says(`Let me look that up. ${HERMES}`), says("Spring."));
  expect(text.replace(/\s+/g, " ")).toBe("Let me look that up. Spring.");
});

test("two calls written at once are both carried out", () => {
  const tools = [{ name: "search_notes" }, { name: "read_note" }];
  expect(writtenCalls(`${HERMES}\n<tool_call>{"name": "read_note", "arguments": {"path": "a.md"}}</tool_call>`, tools).map((c) => c.name)).toEqual(["search_notes", "read_note"]);
});

test("a call that can't be read is asked for again, with a word about why", async () => {
  const { text } = await answers(says('<tool_call>\n{"name": "search_notes", "argu'), says("Spring."));
  expect(text).toBe("Spring.");
  expect(asked).toHaveLength(2);
  expect(asked[1].messages.at(-1)).toMatchObject({ role: "user" });
  expect(JSON.stringify(asked[1].messages.at(-1))).toContain("written out as text");
  expect(tries).toEqual([2, null]);
});

test("a model that only writes markup ends in a sentence, not in the markup", async () => {
  const { text } = await answers(says("<tool_call><function=no_such_tool></function></tool_call>"));
  expect(text).toBe("");
  expect(asked).toHaveLength(3);
  expect(tries).toEqual([2, 3, null]);
  expect(shown).toMatch(/^small\/model wrote code instead of an answer/);
  expect(shown).not.toMatch(/[<>]/);
  expect(rawError(raw)).toContain("no_such_tool"); // only under "Show details"
});

const ORDINARY: [string, string][] = [
  ["an answer about tool calls in a code block", "Models write this:\n\n```xml\n<tool_call>{\"name\": \"search_notes\", \"arguments\": {\"query\": \"x\"}}</tool_call>\n```\n\nThat is all."],
  ["one about them in a sentence", "The tag `<tool_call>` opens a call, and a list like [1] or [[Plan]] is fine. 2 < 3 as well."],
  ["another tag in the middle", "Your note says <tool_call> marks a call in the logs you keep."],
  ["json that was asked for", '{"title": "Plan", "tags": ["plan"]}'],
  ["a web page that was asked for", "<!DOCTYPE html>\n<html><head><title>My garden</title></head><body><h1>Tomatoes</h1></body></html>"],
  ["a link at the start", "[[Plan]] says that you launch in spring."],
  ["a bracket at the end", "It is smaller <"],
  ["a sentence that names the markup and a tool", `Your log has <tool_call> lines where search_notes ran three times. The first was on Monday. ${"Then it went on. ".repeat(30)}`],
  ["a list of the tools as json", '[{"name": "list_notes", "description": "Lists notes."}, {"name": "about_askvault", "description": "About the app."}]'],
  ["the same in a block, with words after it", '```json\n[{"name": "search_notes", "parameters": {"query": "string"}}]\n```\n\nThose are all of them.'],
  ["an example call with an explanation", '```json\n{"name": "search_notes", "arguments": {"query": "launch"}}\n```\n\nThis is how a call looks.'],
  ["a call in a quoted block", '> ```xml\n> <tool_call>{"name": "search_notes", "arguments": {"query": "x"}}</tool_call>\n> ```\n\nThat is how some models write it.'],
  ["a call in a block of a list", '- ```xml\n  <tool_call>{"name": "search_notes", "arguments": {"query": "x"}}</tool_call>\n  ```\n\nThat is one.'],
];
test.each(ORDINARY)("ordinary text comes through unchanged: %s", async (_, text) => {
  expect((await answers(says(text))).text).toBe(text);
  expect(asked).toHaveLength(1);
  expect(shown).toBe("");
});

/** The same words, cut up in other places. Every connection does that in its own way. */
const cut = (text: string, size: number) => () => sse(...(text.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) ?? []).map((t) => words(t)), words("", "stop", usage(0.001)));
test.each([1, 3, 11, 100_000])("how an answer is cut up makes no difference, in pieces of %s", async (size) => {
  for (const [, text] of ORDINARY) {
    asked = [];
    expect((await answers(cut(text, size))).text).toBe(text);
    expect(asked).toHaveLength(1);
  }
  for (const form of Object.values(FORMS))
    for (const before of ["", "Let me look. "]) {
      if (before && /^[{`]/.test(form)) continue; // after words, that is an example
      asked = [];
      const { text, parts } = await answers(cut(before + form, size), says("Spring."));
      expect(text.replace(/\s+/g, " ")).toBe(`${before}Spring.`);
      expect(parts.filter((p) => p.type === "tool-search_notes")).toHaveLength(1);
    }
});

test("ordinary words are shown as they come, without waiting for the end", () => {
  const tools = [{ name: "search_notes" }];
  expect(safeLength("", "Your writing is", tools)).toBe(15);
  expect(safeLength("Your writing", " is warm <b>and", tools)).toBe(15);
  expect(safeLength("Your writing", " is warm <tool", tools)).toBe(9);
  expect(safeLength("Your writing", " is warm <", tools)).toBe(9);
});

test("thoughts written into the answer don't show", async () => {
  expect((await answers(says("<think>The user wants an analysis. {maybe}</think>\n\nIt is warm."))).text).toBe("It is warm.");
});

test.each([
  ["an error page with an error code", page(502)],
  ["an error page that says all is well", page(200)],
  ["an error page as the answer", says(PAGE)],
  ["an error page in a message", failure(502, PAGE)],
  ["an error at the start of the answer", () => sse(breaks("Overloaded"))],
  ["an empty answer", says("")],
  ["a connection that ends", () => sse(words(""))],
  ["a busy provider", failure(429, "Provider returned error", { raw: "small is temporarily rate-limited upstream" })],
])("the model is asked again after %s", async (_, reply) => {
  const { text } = await answers(reply, says("It is warm."));
  expect(text).toBe("It is warm.");
  expect(shown).toBe("");
  expect(tries).toEqual([2, null]);
}, 15_000);

test.each([
  ["page", page(502), /has a problem right now\. Retry/],
  ["page inside the message", failure(502, PAGE), /has a problem right now\. Retry/],
  ["page with a success code", page(200), /kept breaking off/],
  ["nothing", says(""), /sent back nothing/],
])("after three tries there is a plain sentence: %s", async (_, reply, sentence) => {
  const { text } = await answers(reply);
  expect(text).toBe("");
  expect(asked).toHaveLength(3);
  expect(shown).toMatch(sentence);
  expect(shown).not.toMatch(/[<>]|DOCTYPE/);
  expect(rawError(raw)).not.toMatch(/<html|<center/);
}, 15_000);

test.each([
  ["a key that is refused", failure(401, "User not found."), /rejected your key/],
  ["no credit", failure(402, "Insufficient credits"), /credit has run out/],
  ["a question nobody can answer", failure(400, "This prompt is too long"), /This prompt is too long/],
  ["today's free questions", failure(429, "Rate limit exceeded: free-models-per-day. Add 10 credits"), /Today's free questions .* are used up/],
])("asking again doesn't help with %s", async (_, reply, sentence) => {
  await answers(reply);
  expect(asked).toHaveLength(1);
  expect(shown).toMatch(sentence);
});

test("a content filter is named, and not asked again", async () => {
  await answers(() => sse(words("", "content_filter")));
  expect(asked).toHaveLength(1);
  expect(shown).toMatch(/content filter/);
});

test.each([
  ["breaks off with an error", () => sse(words("Your writing "), breaks("Provider disconnected"))],
  ["just ends", () => sse(words("Your writing "))],
])("an answer that %s keeps its words and says that it isn't finished", async (_, reply) => {
  const { text } = await answers(reply);
  expect(text).toBe("Your writing ");
  expect(asked).toHaveLength(1); // the words would change under the reader's eyes
  expect(shown).toMatch(/isn't finished/);
});

test.each([
  ["a tool that isn't there", '<tool_call>{"name": "no_such_tool", "arguments": {"q": "kochi"}}</tool_call>'],
  ["a function that isn't there", "<function=web_search><parameter=q>tides</parameter></function>"],
  ["a call that breaks off", '<tool_call>{"name": "search_notes", "argu'],
])("after a few words, %s is asked for again and never shown", async (_, form) => {
  const { text, parts } = await answers(says(`Let me look. ${form}`), says("It is warm."));
  expect(text.replace(/\s+/g, " ")).toBe("Let me look. It is warm.");
  expect(parts.filter((p) => p.type === "text").every((p) => p.state === "done")).toBe(true);
  expect(asked).toHaveLength(2);
  expect(shown).toBe("");
  shown = "";
  asked = [];
  expect((await answers(says(`Let me look. ${form}`))).text).not.toMatch(/[<>{]/);
  expect(shown).toMatch(/wrote code instead of an answer/); // and not that the connection broke off
});

/** A regular call, with something of it left in the text as well. */
const both = (content: string) => () =>
  sse(words(content), { id: "x", model: "m", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "search_notes", arguments: '{"query": "launch"}' } }] }, finish_reason: null }] }, words("", "tool_calls", usage(0.001)));
test.each(["<tool_call>", HERMES, "Let me look. <tool_call>", `Let me look. ${HERMES}`])("a regular call with %s left in the text runs once", async (content) => {
  const { text, parts } = await answers(both(content), says("Spring."));
  expect(parts.filter((p) => p.type === "tool-search_notes")).toHaveLength(1);
  expect(text).toMatch(/^(Let me look\. )?Spring\.$/);
  expect(asked).toHaveLength(2);
  expect(shown).toBe("");
});

test("the channels of an open OpenAI model don't show", async () => {
  expect((await answers(says("<|channel|>final<|message|>You planned a launch in spring.<|return|>"))).text).toBe("You planned a launch in spring.");
  expect((await answers(says("<|channel|>analysis<|message|>Search? No.<|end|><|start|>assistant<|channel|>final<|message|>In spring."))).text).toBe("In spring.");
});

test("a call that can't be read counts in what the answer cost", async () => {
  const { usage } = await answers(says("<tool_call><function=no_such_tool></function></tool_call>", 0.002), says("It is warm.", 0.003));
  expect(usage).toMatchObject({ input: 200, output: 20 });
  expect(usage.cost).toBeCloseTo(0.005);
});

test("what was spent is known before an answer fails, since nothing is read after that", async () => {
  script({});
  const list = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => (String(url?.url ?? url).includes("/chat/completions") ? says("", 0.002)() : list(url, init)));
  const { createVaultTransport } = await import("@/lib/transport");
  const transport = createVaultTransport({ getModel: () => "small/model", engine: {} as never, vaultId: "here", getLeftOut: () => [], getLeftOutAnywhere: () => [], getAbout: async () => ({}) as never, onError: String });
  const reader = (await transport.sendMessages({ messages: Q as never, trigger: "submit-message", chatId: "c", messageId: undefined, abortSignal: undefined })).getReader();
  const costs: number[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done || value.type === "error") break;
    if (value.type === "message-metadata") costs.push((value.messageMetadata as any).usage.cost);
  }
  expect(costs.map((c) => Math.round(c * 1000))).toEqual([2, 4, 6]);
});

test("tries that came to nothing count in what the answer cost", async () => {
  const { usage } = await answers(says("", 0.002), says("It is warm.", 0.003));
  expect(usage).toMatchObject({ input: 200, output: 20 });
  expect(usage.cost).toBeCloseTo(0.005);
});

test("with no more tools to use, a written call is answered with a request for words", async () => {
  script({ calls: [["list_notes", {}]] });
  const { DEFAULT_SETTINGS } = await import("@/lib/settings");
  const list = globalThis.fetch;
  let n = 0;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url?.url ?? url).includes("/chat/completions")) return list(url, init);
    const body = await bodyOf(init);
    if (body.tool_choice !== "none") return list(url, init);
    asked.push(body);
    return (n++ ? says("Two notes.") : says(HERMES))();
  });
  const reply = await ask(Q, { getOptions: () => ({ ...DEFAULT_SETTINGS.chat, steps: 2 as never }) });
  expect(reply.parts.at(-1).text).toBe("Two notes.");
  expect(JSON.stringify(asked[1].messages.at(-1))).toContain("Answer it now in plain words");
  expect(sent).toHaveLength(1);
});

test("a regular call when no more tools can be used is answered the same way", async () => {
  script({ calls: [["list_notes", {}]] });
  const { DEFAULT_SETTINGS } = await import("@/lib/settings");
  const list = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url?.url ?? url).includes("/chat/completions")) return list(url, init);
    const body = await bodyOf(init);
    if (body.tool_choice !== "none") return list(url, init);
    asked.push(body);
    return (asked.length > 1 ? says("Two notes.") : both(""))();
  });
  const reply = await ask(Q, { getOptions: () => ({ ...DEFAULT_SETTINGS.chat, steps: 2 as never }) });
  expect(reply.parts.at(-1).text).toBe("Two notes.");
  expect(asked).toHaveLength(2);
});

test("a provider that asks for a long wait is not waited for", () => {
  const busy = (after: string) => Object.assign(new Error("busy"), { statusCode: 429, responseHeaders: { "retry-after": after } });
  expect(waitFor(busy("3"), 1)).toBe(3_000);
  expect(waitFor(busy("3600"), 1)).toBeNull();
  expect(waitFor(new Error("x"), 1)).toBe(1_000);
  expect(waitFor(new Error("x"), 2)).toBe(4_000);
  expect(waitFor(new BadAnswer("empty"), 1)).toBe(0);
  expect(worthAnotherTry(new DOMException("stopped", "AbortError"))).toBe(false);
  expect(worthAnotherTry(new TypeError("Failed to fetch"))).toBe(true);
});

// ---- the server between askvault and OpenRouter waits for five minutes ------

/** An answer that goes on for so many seconds, and then ends without a word about why. */
const endsAfter = (seconds: number, delta: object | null, how: "error" | "end" = "error") => () =>
  new Response(
    new ReadableStream({
      async start(c) {
        const bytes = new TextEncoder().encode(delta ? `data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: "", ...delta } }] })}\n\n` : ": OPENROUTER PROCESSING\n\n");
        for (let t = 0; t < seconds; t += 10) {
          c.enqueue(bytes);
          await new Promise((done) => setTimeout(done, 10_000));
        }
        if (how === "end") c.close();
        else c.error(new TypeError("network error"));
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
async function inTime(...replies: (() => Response)[]) {
  vi.useFakeTimers();
  const going = answers(...replies);
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  return going;
}

test.each([
  ["thinks", { reasoning: "Hm. " }, "error"],
  ["thinks, and the connection just ends", { reasoning: "Hm. " }, "end"],
  ["says nothing yet", null, "error"],
  ["is writing", { content: "Word after word. " }, "error"],
] as const)("a model that is ended by the server while it %s isn't paid for again, and the reason is named", async (_, delta, how) => {
  await inTime(endsAfter(300, delta, how));
  expect(asked).toHaveLength(1);
  expect(shown).toMatch(/took longer than the 5 minutes askvault's server can wait for one step\. Choose a lower thinking effort, or a faster model\./);
});

test("the server's own page after that time counts as the same", async () => {
  vi.useFakeTimers();
  script({});
  const list = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url?.url ?? url).includes("/chat/completions")) return list(url, init);
    asked.push(1);
    await new Promise((done) => setTimeout(done, 300_000));
    return new Response("FUNCTION_INVOCATION_TIMEOUT", { status: 504 });
  });
  const going = ask(Q, { onError: (e) => (shown = explainError(e, "small/model")) });
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  await going;
  expect([asked.length, shown.includes("5 minutes")]).toEqual([1, true]);
});

test("a connection that breaks earlier is still tried again", async () => {
  const { text } = await inTime(endsAfter(200, { reasoning: "Hm. " }), says("Here it is."));
  expect([asked.length, text]).toEqual([2, "Here it is."]);
});

test("a refusal after a long time keeps its own reason", async () => {
  const late = () => new Response(new ReadableStream({
    async start(c) {
      await new Promise((done) => setTimeout(done, 295_000));
      c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(words("", "content_filter", usage(0.001)))}\n\n`));
      c.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
  await inTime(late);
  expect(shown).toContain("content filter");
});
