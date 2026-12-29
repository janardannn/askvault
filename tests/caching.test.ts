import { beforeEach, expect, test, vi } from "vitest";
import type { Engine, Filters } from "@/lib/engine/protocol";
import { DEFAULT_SETTINGS, type ChatOptions } from "@/lib/settings";
import { engineFor } from "./engine-fakes";
import { ask, script, sent, user, VAULT, type Step } from "./fake-chat";

/* eslint-disable @typescript-eslint/no-explicit-any */
beforeEach(() => script({ text: "ok" }));

const ID = "0b0f6a52-6f6e-4c1c-9d53-0a4d2f3f7c11";

/** A whole chat. Every question goes out with what was said before, saved and opened again in between. */
async function chat(questions: string[], opts: Parameters<typeof ask>[1] = {}) {
  let messages: any[] = [];
  for (const [i, text] of questions.entries()) {
    messages.push(user(`q${i}`, text));
    messages.push(await ask(messages, opts));
    messages = JSON.parse(JSON.stringify(messages));
  }
  return messages;
}

const wire = (request: any): string[] => request.messages.map((m: any) => JSON.stringify(m));
/** The requests that changed something the one before had sent, instead of only adding to it. */
const changes = () => sent.flatMap((request, n) => (n && !wire(sent[n - 1]).every((m, i) => m === wire(request)[i]) ? [n] : []));

// ---- what was sent stays the same -------------------------------------------

const thought = (text: string, signature?: string) => ({ type: "reasoning.text", text, format: "anthropic-claude-v1", index: 0, ...(signature ? { signature } : {}) });

test.each([[[]], [["Journal"]]])("every request starts with exactly what the last one sent, from step to step and from question to question, with %j left out", async (leftOut) => {
  script(
    {
      reasoning: [thought("Let me "), thought("look.", "sig-1")],
      text: "Looking.",
      // the first call takes longest, and one has inputs that are left empty
      calls: [["search_notes", { query: "launch", folder: null, limit: null }], ["read_note", { path: "Work/Plan.md" }], ["find_exact", { text: "launch" }]],
    },
    { reasoning: [{ type: "reasoning.encrypted", data: "c2VjcmV0", format: "openai-responses-v1" }], calls: [["read_note", { path: "Nope.md" }], ["list_notes", { after: "last week" }]] },
    { calls: [["read_note", { page: "one" }], ["search_notes", '{"query": "lau'], ["search_notes", '"launch"'], ["read_note", "null"]] },
    { text: "Spring." },
    { calls: [["list_notes", { sort: "date" }]] },
    { calls: [["related_notes", { path: "Work/Plan.md" }], ["read_note", { path: "Journal/Diary.md" }]] },
    { text: "Three." },
    { text: "You're welcome." },
  );
  const { engine } = await engineFor({ "Work/Plan.md": "# Plan\nLaunch in spring. See [[Diary]].", "Journal/Diary.md": "# Diary\nThe launch scares me." });
  const search = engine.search.bind(engine);
  vi.spyOn(engine, "search").mockImplementation(async (...args) => {
    await new Promise((r) => setTimeout(r, 20));
    return search(...args);
  });
  await chat(["When is the launch?", "How many notes are there?", "Thanks"], { engine: engine as unknown as Engine, getLeftOut: () => leftOut });
  expect(sent).toHaveLength(8);
  expect(JSON.stringify(sent.at(-1).messages).includes("scares me")).toBe(!leftOut.length);
  expect(changes()).toEqual([]);
  for (const request of sent) {
    expect(request.tools).toEqual(sent[0].tools);
    for (const call of request.messages.flatMap((m: any) => m.tool_calls ?? [])) expect(JSON.parse(call.function.arguments)).toEqual(expect.any(Object));
  }
});

test("an input packed into a string is unpacked", async () => {
  script({ calls: [["search_notes", JSON.stringify(JSON.stringify({ query: "launch", folder: null }))]] }, { text: "ok" });
  const [, answer] = await chat(["q"]);
  expect(answer.parts.find((p: any) => p.type === "tool-search_notes")).toMatchObject({ state: "output-available", input: { query: "launch" } });
});

test("an input that is a list is sent as an empty one, since some providers refuse a chat over it", async () => {
  script({ calls: [["search_notes", '[{"query":"launch"}]']] }, { text: "ok" }, { text: "Sure." });
  await chat(["q", "Thanks"]);
  for (const request of sent.slice(1)) expect(request.messages.find((m: any) => m.tool_calls).tool_calls[0].function.arguments).toBe("{}");
  expect(changes()).toEqual([]);
});

const BIG = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Log/${i}.md`, `# Day ${i}\n${`We talked about option ${i} again. `.repeat(200)}`]));
/** An answer that reads this many big notes, one after the other. */
const reading = (notes: number, from = 0): Step[] => [
  ...Array.from({ length: notes }, (_, i): Step => ({ calls: [["read_note", { path: `Log/${from + i}.md` }]] })),
  { text: `That was ${notes} notes.` },
];

test("when a chat outgrows the model, what was sent changes only now and then", async () => {
  script(...reading(8), ...reading(8, 8), ...reading(8, 16));
  const { engine } = await engineFor(BIG);
  const onCompact = vi.fn();
  await chat(["What happened first?", "And then?", "And after that?"], { engine: engine as unknown as Engine, onCompact });
  expect(sent).toHaveLength(27);

  const size = (request: any) => JSON.stringify(request.messages.slice(1)).length / 4;
  const budget = 32_000 * 0.65 - 1500;
  const all = 24 * size({ messages: [null, ...sent[1].messages.slice(3, 4)] });
  expect(all).toBeGreaterThan(2 * budget);
  // one jump for every quarter of the budget that didn't fit
  expect(changes().length).toBeGreaterThan(1);
  expect(changes().length).toBeLessThanOrEqual(Math.ceil((all - budget) / (budget / 4)) + 1);
  expect(changes().length).toBeLessThan(sent.length / 3);

  for (const [n, request] of sent.entries()) {
    expect(size(request)).toBeLessThan(budget * 1.1); // the budget counts a little less than JSON does
    const [, ...rest] = request.messages;
    expect(rest[0].role).toBe("user");
    expect(rest.filter((m: any) => m.role === "user").at(-1).content).toBe(["What happened first?", "And then?", "And after that?"][Math.floor(n / 9)]);
    if (n % 9) expect(rest.at(-1).content).toContain("again. We talked");
    const calls = rest.flatMap((m: any) => m.tool_calls ?? []).map((c: any) => c.id);
    expect(rest.filter((m: any) => m.role === "tool").map((m: any) => m.tool_call_id)).toEqual(calls);
  }
  // the model hears that something is missing from the moment it is, and the person once per answer
  const told = sent.map((r) => JSON.stringify(r.messages[0]).includes("were left out to fit"));
  const isMissing = sent.map((r) => !JSON.stringify(r.messages).includes("What happened first?"));
  expect(isMissing).toContain(true);
  expect(told).toEqual(isMissing);
  expect(onCompact).toHaveBeenCalledTimes(new Set(isMissing.flatMap((gone, n) => (gone ? [Math.floor(n / 9)] : []))).size);
});

test("a call to a tool the model made up stays in the chat, so what was sent still holds", async () => {
  script({ calls: [["open_door", { path: "a" }], ["list_notes", {}]] }, { text: "ok" }, { text: "Sure." });
  await chat(["q", "Thanks"]);
  expect(sent).toHaveLength(3);
  expect(changes()).toEqual([]);
});

test("what fits depends on the model that answers, also when another one is chosen meanwhile", async () => {
  script(...reading(14));
  const { engine } = await engineFor(BIG);
  await chat(["q"], { engine: engine as unknown as Engine, getModel: () => (sent.length < 2 ? "wide/model" : "small/model") });
  expect(new Set(sent.map((r) => r.model))).toEqual(new Set(["wide/model"]));
  expect(JSON.stringify(sent.at(-1).messages).length / 4).toBeGreaterThan(20_000);
  expect(changes()).toEqual([]);
});

// ---- asking providers to remember -------------------------------------------

test("a chat is known to OpenRouter by its random id only, and by nothing else that an id could say", async () => {
  await ask([user("1", "hi")], { chatId: ID });
  expect(sent[0].session_id).toBe(ID);
  for (const chatId of [undefined, "", "c", "Divorce-lawyer", "x".repeat(300), `${ID}-Garden`, ID.toUpperCase(), "00000000-0000-0000-0000-000000000000"]) {
    script({ text: "ok" });
    await ask([user("1", "hi")], { chatId });
    expect(sent[0]).not.toHaveProperty("session_id");
  }
});

const MARK = { type: "ephemeral" };
const marksIn = (messages: any[]) => messages.flatMap((m, i) => (JSON.stringify(m).includes("cache_control") ? [i] : []));

test("Claude is asked to remember the whole request", async () => {
  script({ calls: [["list_notes", {}]] }, { text: "ok" });
  await chat(["q"], { getModel: () => "anthropic/claude-sonnet-5.6", chatId: ID });
  expect(sent).toHaveLength(2);
  for (const request of sent) {
    expect(request.cache_control).toEqual(MARK);
    expect(request.session_id).toBe(ID);
    expect(request.provider).toEqual({ data_collection: "deny" });
    expect(marksIn(request.messages)).toEqual([]);
  }
});

test("Qwen models that charge for keeping things get a mark, on the last message", async () => {
  script({ calls: [["list_notes", {}], ["find_exact", { text: "launch" }]] }, { text: "ok" });
  await chat(["q", "r"], { getModel: () => "qwen/keeps" });
  expect(sent).toHaveLength(3);
  expect(sent[0].messages.at(-1)).toEqual({ role: "user", content: [{ type: "text", text: "q", cache_control: MARK }] });
  expect(sent[1].messages.at(-1)).toMatchObject({ role: "tool", cache_control: MARK });
  expect(sent[2].messages.at(-1)).toEqual({ role: "user", content: [{ type: "text", text: "r", cache_control: MARK }] });
  for (const request of sent) {
    expect(marksIn(request.messages)).toEqual([request.messages.length - 1]);
    expect(request).not.toHaveProperty("cache_control");
  }
});

test("other models are asked for nothing", async () => {
  for (const model of ["small/model", "openai/keeps", "google/keeps", "deepseek/deepseek-v3.2", "qwen/forgets", "qwen/not-on-the-list", "other/anthropic"]) {
    script({ text: "ok" });
    await ask([user("1", "hi")], { getModel: () => model, chatId: ID });
    const { session_id, ...rest } = sent[0];
    expect(session_id).toBe(ID);
    expect(JSON.stringify(rest)).not.toContain("cache");
  }
});

test("how much was reused is added up over an answer, and left out when nobody says", async () => {
  const usage = (prompt_tokens: number, details?: object) => ({ prompt_tokens, completion_tokens: 1, total_tokens: prompt_tokens + 1, ...(details ? { prompt_tokens_details: details } : {}) });
  const steps = (...all: object[]) => script(...all.map((u, i): Step => (i < all.length - 1 ? { calls: [["list_notes", {}]], usage: u } : { text: "ok", usage: u })));
  const used = async () => (await ask([user("1", "q")])).metadata.usage;

  steps(usage(1000, { cached_tokens: 0, cache_write_tokens: 900 }), usage(1500, { cached_tokens: 900 }), usage(2000, { cached_tokens: 1400 }));
  expect(await used()).toMatchObject({ input: 4500, output: 3, cost: null, cached: 2300 });
  steps(usage(1000, { cached_tokens: 0 }));
  expect((await used()).cached).toBe(0);
  steps(usage(1000), usage(1500));
  const unsaid = await used();
  expect(unsaid).toMatchObject({ input: 2500, output: 2, cost: null, requests: 2, sent: { tokens: 1000, cost: null } });
  expect(unsaid).not.toHaveProperty("cached");
  steps(usage(1000, {}));
  expect(await used()).not.toHaveProperty("cached");
});

test("changing the limits is the one thing that changes the instructions within a day", async () => {
  let filters: Filters = {};
  script({ text: "ok" });
  await ask([user("1", "q")], { getFilters: () => filters });
  await ask([user("1", "q")], { getFilters: () => filters });
  filters = { folder: "Work" };
  await ask([user("1", "q")], { getFilters: () => filters });
  expect(wire(sent[1])).toEqual(wire(sent[0]));
  expect(wire(sent[2])[0]).not.toBe(wire(sent[0])[0]);
});

// ---- what people can choose under Settings, Advanced -------------------------

const choose = (change: Partial<ChatOptions>) => ({ getOptions: () => ({ ...DEFAULT_SETTINGS.chat, ...change }) });

test.each([
  ["anthropic/claude-sonnet-5.6", { cache_control: MARK }, { cache_control: { ...MARK, ttl: "1h" } }, {}],
  ["openai/keeps", {}, { prompt_cache_options: { ttl: "12h" } }, { prompt_cache_options: { mode: "explicit" } }],
  ["qwen/keeps", { marks: 1 }, { marks: 1 }, {}],
  ["google/keeps", {}, {}, {}],
  ["small/model", {}, {}, {}],
])("%s is asked to hold a chat as long as was chosen", async (id, short, long, off) => {
  for (const [reuse, expected] of [["short", short], ["long", long], ["off", off]] as const) {
    script({ text: "ok" });
    await ask([user("1", "hi")], { getModel: () => id, chatId: ID, ...choose({ reuse }) });
    const { cache_control, prompt_cache_options, session_id, messages } = sent[0];
    const marks = marksIn(messages).length || undefined;
    expect(JSON.parse(JSON.stringify({ cache_control, prompt_cache_options, marks }))).toEqual(expected);
    expect(session_id).toBe(reuse === "off" ? undefined : ID);
  }
});

test("the number of steps can be chosen, and the last one has to be an answer", async () => {
  for (const steps of [8, 32] as const) {
    script(...Array.from({ length: 40 }, (_, i): Step => (i === steps - 1 ? { text: "ok" } : { calls: [["list_notes", {}]] })));
    await ask([user("1", "q")], choose({ steps }));
    expect(sent).toHaveLength(steps);
    expect(sent.map((r) => r.tool_choice === "none").indexOf(true)).toBe(steps - 1);
  }
});

test("how much a search returns can be chosen, and the model may still ask for more or less", async () => {
  const { engine } = await engineFor(VAULT);
  const search = vi.spyOn(engine, "search");
  const opts = { engine: engine as unknown as Engine };
  for (const [matches, usual, most] of [[4, 4, 10], [8, 8, 20], [16, 16, 40]] as const) {
    search.mockClear();
    script({ calls: [["search_notes", { query: "launch" }], ["search_notes", { query: "spring", limit: 500 }], ["search_notes", { query: "plan", limit: 2 }]] }, { text: "ok" });
    await ask([user("1", "q")], { ...opts, ...choose({ matches }) });
    expect(search.mock.calls.map(([, o]) => o!.limit)).toEqual([usual, most, 2]);
    expect(JSON.stringify(sent[0].tools)).toContain(`at most ${most}. Default ${usual}.`);
  }
});

test("less of a long chat is sent when that was chosen, also for a model that could hold it all", async () => {
  const { engine } = await engineFor(BIG);
  const size = () => JSON.stringify(sent.at(-1).messages.slice(1)).length / 4;
  const opts = { engine: engine as unknown as Engine, getModel: () => "wide/model" };
  script(...reading(12));
  await ask([user("1", "q")], { ...opts, ...choose({ space: 16_000 }) });
  expect(size()).toBeLessThan(16_000 * 1.1);
  script(...reading(12));
  await ask([user("1", "q")], opts);
  expect(size()).toBeGreaterThan(20_000);
});

test("a choice counts from the next question, not in the middle of an answer", async () => {
  let chosen: ChatOptions = DEFAULT_SETTINGS.chat;
  script(...reading(3), { text: "ok" });
  const { engine } = await engineFor(BIG);
  const getOptions = () => (sent.length === 1 ? (chosen = { reuse: "off", steps: 8, matches: 4, searches: 5, space: 16_000, length: 0 }) : chosen);
  await chat(["q", "r"], { engine: engine as unknown as Engine, getModel: () => "anthropic/claude-sonnet-5.6", chatId: ID, getOptions });
  chosen = { ...chosen, reuse: "off" };
  expect(sent.slice(0, 4).every((r) => r.cache_control && r.session_id)).toBe(true);
});

test("the name of a note stays out once its folder is left out, also after its text had to make room", async () => {
  let leftOut: string[] = [];
  const { engine } = await engineFor({ ...BIG, "Journal/Zanzibar affair.md": "# Zanzibar affair\n\n## With Priya\nNobody knows." });
  const opts = { engine: engine as unknown as Engine, getLeftOut: () => leftOut };
  script({ calls: [["read_note", { path: "Zanzibar affair", heading: "With Priya" }]] }, { text: "ok" }, ...reading(8), ...reading(8, 8));
  const said: any[] = [user("1", "q")];
  said.push(await ask(said, opts));
  expect(JSON.stringify(sent.at(-1).messages)).toContain("With Priya");
  leftOut = ["Journal"];
  const before = sent.length;
  for (const id of ["2", "3"]) {
    said.push(user(id, "And the log?"));
    said.push(await ask(said, opts));
  }
  expect(sent.length).toBe(before + 18);
  expect(JSON.stringify(sent.slice(before).map((r) => r.messages))).not.toMatch(/Zanzibar|Priya/);
});
