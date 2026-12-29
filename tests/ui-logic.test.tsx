import { expect, test, vi } from "vitest";
import { embeddingCost, EMBEDDING_MODELS } from "@/app/lib/embedding-models";
import { chatCost, costRows, reusedPart } from "@/app/lib/cost";
import { fetchCompanies } from "@/app/lib/companies";
import { anyOf, plural, money } from "@/app/lib/format";
import { buildNoteIndex, findMentions } from "@/app/lib/note-index";
import { sourcesOf } from "@/app/lib/sources";
import { askStarters, thoroughStarters } from "@/app/lib/starters";
import { describeStatus } from "@/app/lib/status-text";
import { toolText } from "@/app/lib/tool-text";
import { DEFAULT_SETTINGS, engineConfig } from "@/lib/settings";

/* eslint-disable @typescript-eslint/no-explicit-any */

const found = (text: string, paths: string[]) => findMentions(text, buildNoteIndex("V", paths)).map((m) => m.path);

test("a note name inside a longer name is not a match", () => {
  expect(found("Read blog.md first, then changelog.md.", ["log.md"])).toEqual([]);
  expect(found("Read log.md first.", ["log.md"])).toEqual(["log.md"]);
  expect(found("It is in Old/log.md now", ["log.md"])).toEqual([]);
  expect(found("log.mdx is code", ["log.md"])).toEqual([]);
  expect(found("Überlog.md", ["log.md"])).toEqual([]);
});

test("the longest real path wins, spaces and case included", () => {
  const paths = ["Projects/Road map.md", "map.md", "Journal/2026-12-01.md"];
  expect(found("See projects/road map.md and 2026-12-01.md", paths)).toEqual(["Projects/Road map.md", "Journal/2026-12-01.md"]);
});

test("a file name shared by several notes is only matched with its folder", () => {
  const paths = ["A/index.md", "B/index.md"];
  expect(found("index.md or B/index.md", paths)).toEqual(["B/index.md"]);
});

test("wikilinks and line numbers are understood", () => {
  const idx = buildNoteIndex("V", ["Projects/Harbour.md"]);
  const [wiki] = findMentions("see [[Harbour#Decisions|the harbour app]]", idx);
  expect(wiki).toMatchObject({ path: "Projects/Harbour.md", heading: "Decisions", label: "the harbour app" });
  const [line] = findMentions("(Projects/Harbour.md:12)", idx);
  expect(line).toMatchObject({ path: "Projects/Harbour.md", line: 12, label: "Projects/Harbour.md:12" });
  expect(findMentions("[[Nothing here]]", idx)).toEqual([]);
});

test("matching stays fast with 5,000 notes while an answer streams", () => {
  const paths = Array.from({ length: 5000 }, (_, i) => `Folder ${i % 40}/Some long note name number ${i}.md`);
  const idx = buildNoteIndex("V", paths);
  const answer = paths.slice(0, 40).map((p) => `- ${p} says something useful about the topic at hand`).join("\n");
  const start = performance.now();
  for (let i = 0; i < 200; i++) findMentions(answer.slice(0, (answer.length * i) / 200), idx);
  expect(performance.now() - start).toBeLessThan(1000);
  expect(findMentions(answer, idx)).toHaveLength(40);
});

const hit = (path: string, startLine: number, via: string[], heading = "") => ({ path, heading, startLine, endLine: startLine + 3, text: "t", score: 1, via });
const done = (tool: string, output: unknown, input: unknown = {}) => ({ type: `tool-${tool}`, state: "output-available", input, output });

test("sources put notes the answer names first, and say how each section was found", () => {
  const idx = buildNoteIndex("V", ["a.md", "b.md", "c.md", "d.md"]);
  const sources = sourcesOf(
    [
      done("search_notes", [hit("a.md", 1, ["keyword"]), hit("b.md", 5, ["meaning"], "Plan")]),
      done("search_notes", [hit("b.md", 5, ["keyword"], "Plan")]),
      done("find_exact", { matches: 1, notes: 1, hits: [{ path: "c.md", line: 9, text: "x" }] }),
      done("read_note", { path: "c.md", content: "", page: 1, pages: 1, modifiedAt: "" }),
      done("list_notes", { total: 1, notes: [{ path: "d.md" }] }),
      { type: "text", text: "It is in b.md." },
    ] as any,
    idx,
  );
  expect(sources.map((s) => [s.path, s.cited, s.read])).toEqual([["b.md", true, false], ["c.md", false, true], ["a.md", false, false]]);
  expect(sources[0].sections).toEqual([{ heading: "Plan", startLine: 5, endLine: 8, text: "t", via: ["meaning", "keyword"] }]);
  expect(sources[1].sections[0]).toMatchObject({ startLine: 9, endLine: 9, via: ["exact"] });
});

test("sources still work for chats saved by the previous version", () => {
  const sources = sourcesOf(
    [
      done("search_vault", [{ path: "a.md", matches: [{ line: 3, text: "x" }] }, { path: "b.md", matches: [] }]),
      done("list_notes", [{ path: "c.md", modifiedAt: "", sizeKB: 1 }]),
      done("read_note", { path: "b.md", content: "x", truncated: false, modifiedAt: "" }),
      { type: "tool-search_vault", state: "output-error", errorText: "x", input: {} },
      { type: "text", text: "See c.md" },
    ] as any,
    buildNoteIndex("V", ["a.md", "b.md", "c.md"]),
  );
  expect(sources.map((s) => s.path)).toEqual(["c.md", "b.md", "a.md"]);
});

test("a chat's cost adds up, and says when part of it is unknown", () => {
  const msg = (cost: number | null | undefined) => ({ role: "assistant", metadata: cost === undefined ? {} : { usage: { input: 100, output: 10, cost } } });
  expect(chatCost([msg(0.02), msg(0.03), { role: "user" }] as any)).toMatchObject({ cost: 0.05, input: 200, output: 20, answers: 2, unknown: 0 });
  expect(chatCost([msg(0.02), msg(null), msg(undefined)] as any)).toMatchObject({ cost: 0.02, unknown: 2 });
});

test("what caching saved is said only where it saved money", () => {
  const usage = (over: object) => ({ input: 13_500, output: 90, cost: 0.02, cached: 8400, ...over });
  expect(reusedPart(usage({}))).toEqual({
    text: "62% reused",
    title: "8,400 of 13,500 tokens were still held by the provider from the step before, and cost less.",
  });
  expect(reusedPart(usage({ cached: 20 }))?.text).toBe("1% reused"); // never "0%"
  expect(reusedPart(usage({ cached: 13_490 }))?.text).toBe("99% reused"); // never more than was
  expect(reusedPart(usage({ cached: 99_999 }))?.title).toContain("13,500 of 13,500");
  for (const nothing of [{ cached: 0 }, { cached: undefined }, { cached: -5 }, { cost: 0 }, { cost: null }, { input: 0 }]) expect(reusedPart(usage(nothing))).toBeNull();
  expect(reusedPart(undefined)).toBeNull();

  const answered = (over: object) => ({ role: "assistant", metadata: { usage: usage(over) } });
  expect(chatCost([answered({}), answered({ cached: 600 }), answered({ cached: undefined }), answered({ cost: 0 }), { role: "user" }])).toMatchObject({ cached: 9000, input: 54_000 });
});

test("numbers and money are written for people", () => {
  expect([plural(1, "note"), plural(2001, "note")]).toEqual(["1 note", "2,001 notes"]);
  expect([money(0), money(0.004), money(0.034), money(12)]).toEqual(["$0.00", "under $0.01", "$0.03", "$12.00"]);
});

test("the index state is described in words", () => {
  const base = { state: "idle" as const, notes: 2001, sections: 18002, embedded: 0, failed: [], updatedAt: 1 };
  expect(describeStatus(base).text).toBe("2,001 notes, up to date");
  expect(describeStatus({ ...base, state: "indexing", done: 340, total: 2001 }).text).toBe("Reading 340 of 2,001");
  expect(describeStatus({ ...base, failed: ["x.md"] }).text).toBe("2,001 notes, 1 couldn't be read");
  expect(describeStatus({ ...base, state: "error", message: "Folder access was lost." }).tone).toBe("bad");
});

test("starter questions use the person's own folders, tags and notes", () => {
  const facets = { folders: [{ path: "Projects", notes: 40 }, { path: "Projects/Harbour", notes: 9 }], tags: [{ tag: "sleep", notes: 12 }] };
  const recent = [{ path: "Journal/Boat trip.md", title: "Boat trip", date: "2026-12-20", modifiedAt: "", sizeKB: 1, tags: [] }];
  const text = askStarters(facets, recent).map((s) => s.text).join("\n");
  expect(text).toContain("Projects");
  expect(text).toContain("#sleep");
  expect(text).toContain("Boat trip");
  expect(thoroughStarters(facets)[0].filters).toBeTruthy();
  expect(askStarters({ folders: [], tags: [] }, [])).toEqual([]);
});

test("search by meaning counts as on only for the vault and companies it was agreed for", () => {
  const meaning = { enabled: true, model: "baai/bge-m3", vaultId: "one", providers: ["deepinfra"] };
  const settings = { ...DEFAULT_SETTINGS, excluded: { one: ["Private"] }, meaning };
  expect(engineConfig(settings, "k", "one")).toEqual({
    excluded: ["Private"], embedding: { apiKey: "k", model: "baai/bge-m3", providers: ["deepinfra"], allowTraining: false },
  });
  expect(engineConfig(settings, "k", "two")).toEqual({ excluded: [], embedding: null });
  expect(engineConfig({ ...settings, meaning: { ...meaning, enabled: false } }, "k", "one").embedding).toBeNull();
  expect(engineConfig({ ...settings, meaning: { ...meaning, providers: [] } }, "k", "one").embedding).toBeNull();
});

test("the companies that receive notes are read from the list, one name each", async () => {
  const answer = (endpoints: unknown) => vi.stubGlobal("fetch", async () => Response.json({ data: { endpoints } }));
  answer([
    { provider_name: "Google", tag: "google-vertex/us-central1" }, { provider_name: "Google", tag: "google-vertex/europe" },
    { provider_name: "Google AI Studio", tag: "google-ai-studio" }, { provider_name: "Nameless" },
  ]);
  expect(await fetchCompanies("google/gemini-embedding-001")).toEqual([{ slug: "google-vertex", name: "Google" }, { slug: "google-ai-studio", name: "Google AI Studio" }]);
  answer([]);
  await expect(fetchCompanies("a/b")).rejects.toThrow();
  vi.unstubAllGlobals();
});

test("a list of names reads as a sentence", () => {
  expect([anyOf(["A"]), anyOf(["A", "B"]), anyOf(["A", "B", "C"])]).toEqual(["A", "A or B", "A, B or C"]);
});

test("the price of search by meaning is worked out per model", () => {
  const small = EMBEDDING_MODELS.find((m) => m.id === "openai/text-embedding-3-small")!;
  expect(embeddingCost(small.id, 1_500_000)).toBeCloseTo(0.03);
  expect(embeddingCost("someone/unknown", 1000)).toBeNull();
});

test("a tool call is described even while its input is half written or malformed", () => {
  const doing = (tags: unknown) => toolText({ type: "tool-list_notes", state: "input-streaming", input: { tags } }).doing;
  expect(doing(["#work", "home"])).toBe("Listing notes tagged #work #home");
  expect(doing("work")).toBe("Listing notes tagged #work");
  expect(doing([null, "work"])).toBe("Listing notes tagged #work");
  expect(doing(undefined)).toBe("Listing notes");
});

test("the parts of a question's cost add up to what was charged", () => {
  const usage = { input: 9000, output: 300, cost: 0.02, web: 2, webCost: 0.015, requests: 3, sent: { tokens: 2000, cost: 0.001 }, inputCost: 0.004 };
  const rows = costRows(usage, { tokens: 500, cost: 0.002 });
  expect(rows.map((r) => [r.name.split(",")[0], r.tokens])).toEqual([
    ["Sending your question", 2000],
    ["Sending it again twice", 7000],
    ["Writing the answer", 300],
    ["2 web searches", null],
    ["Tries that ended without an answer", 500],
  ]);
  expect(rows.reduce((sum, r) => sum + r.cost!, 0)).toBeCloseTo(0.022);
  expect(costRows({ input: 10, output: 1, cost: 0.1 })).toEqual([]); // from before the parts were kept
  expect(costRows({ ...usage, inputCost: null, sent: { tokens: 2000, cost: null } }).map((r) => r.cost)).toEqual([null, null, null, 0.015]);
  expect(chatCost([{ role: "user", metadata: { lost: { tokens: 500, cost: 0.002 } } }] as any)).toMatchObject({ cost: 0.002, input: 500, answers: 0 });
});
