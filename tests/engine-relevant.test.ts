/** Which notes Thorough suggests to read. Every one costs money, so a shared common word isn't enough. */
import { beforeEach, expect, test, vi } from "vitest";
import { questions } from "@/eval/questions";
import vault from "@/eval/vault";
import { understand } from "@/lib/engine/relevant";
import { engineFor, ON, stubEmbeddings } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";

const TECH = ["kernel", "docker", "postgres", "react", "nginx", "redis", "kafka", "webpack", "oauth", "graphql"];
const COMMON = ["read", "entry", "personal", "journal", "open", "access", "point", "log", "record", "write"];
const files: Record<string, string> = { ...vault };
for (let i = 0; i < 200; i++)
  files[`Tech/${TECH[i % 10]} ${i}.md`] = `# ${TECH[i % 10]} guide ${i}\n\nSet the ${COMMON[i % 10]} option before the ${COMMON[(i + 3) % 10]} step.\n\n## Setup\n\nCheck the ${TECH[(i + 4) % 10]} output.\n`;
for (let i = 0; i < 60; i++) {
  const day = `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;
  files[`Journal/2026/${day}.md`] = "# A day\n\nWalked by the river with Mira and talked about the move.\n";
}
const NIGHT = "Journal/2026/The night I nearly quit.md";
files[NIGHT] = "# The night I nearly quit\n\nI sat in the car for an hour and thought about leaving. Mira called.\n";

let engine: Awaited<ReturnType<typeof engineFor>>["engine"];
beforeEach(async () => {
  vi.unstubAllGlobals();
  engine ??= (await engineFor(files)).engine;
});
const likely = async (question: string, from = engine) => (await from.relevant(question)).filter((n) => n.likely).map((n) => n.path);

test.each([
  "Read and explain my personal journal entry The night I nearly quit",
  "explain my personal journal entry about nearly quitting",
  "Please read [[The night I nearly quit]] and tell me what it means",
])("asking about one entry gives that entry, not technical notes: %s", async (question) => {
  expect(await likely(question)).toEqual([NIGHT]);
});

test("a day means the note of that day", async () => {
  for (const day of ["2026-03-15", "15 March 2026", "March 15th", "15 mar"])
    expect(await likely(`read my journal entry from ${day} and explain it`), day).toEqual(["Journal/2026/2026-03-15.md"]);
});

test("one entry without saying which ticks nothing, but shows the journal", async () => {
  const found = await engine.relevant("read and explain a personal journal entry");
  expect(found.filter((n) => n.likely)).toEqual([]);
  expect(found.length).toBeGreaterThan(20);
  expect(found.every((n) => n.path.startsWith("Journal/"))).toBe(true);
});

test("the whole journal can be asked for, and so can the latest entry", async () => {
  const all = await likely("What do my journal entries say?");
  expect(all.length).toBeGreaterThan(60);
  expect(all.every((p) => p.startsWith("Journal/"))).toBe(true);
  expect(await likely("explain my latest journal entry")).toHaveLength(1);
});

test("a subject gets every note about it, however many there are", async () => {
  const found = await likely("How has my thinking on kafka changed?");
  expect(Object.keys(files).filter((p) => p.startsWith("Tech/kafka")).every((p) => found.includes(p))).toBe(true);
});

test("nothing is lost of what search by words can find in the made-up vault", async () => {
  const small = (await engineFor(vault)).engine;
  for (const q of questions.filter((q) => ["exact words", "dates"].includes(q.kind))) {
    const found = (await small.relevant(q.ask, { filters: q.filters })).filter((n) => n.likely).map((n) => n.path);
    expect(q.right.some((p) => found.includes(p)), q.ask).toBe(true);
    expect(found.length, q.ask).toBeLessThan(15);
  }
});

test("a subject in two parts, symbols, and languages without spaces", async () => {
  const e = (await engineFor({ "a.md": "The kettle leaks.", "b.md": "Water pressure is low.", "c.md": "How has every thing changed", "d.md": "We moved to C++ in May.", "e.md": "Vitamin C", "f.md": "港の停泊料は高い" })).engine;
  expect((await likely("How has every kettle, and the water pressure, changed?", e)).sort()).toEqual(["a.md", "b.md"]);
  expect(await likely("What do my notes say about C++?", e)).toContain("d.md");
  expect(await likely("停泊料", e)).toEqual(["f.md"]);
  expect(await e.relevant("   ")).toEqual([]);
});

test("filters and left-out folders hold, also for a note that is named", async () => {
  expect((await engine.relevant("read the note The night I nearly quit", { filters: { folder: "Tech" } })).some((n) => n.path === NIGHT)).toBe(false);
  const { engine: other } = await engineFor(new FakeFolder({ ...files }), { excluded: ["Journal"], embedding: null });
  expect((await other.relevant("read my journal entry The night I nearly quit")).some((n) => n.path.startsWith("Journal/"))).toBe(false);
});

test("closeness in meaning adds what stands out, not a share of the vault", async () => {
  // one direction for the subject, and the usual noise for all else
  let seed = 3;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 0.6;
  const calls = stubEmbeddings((b) => Response.json({ data: b.input.map((t: string, index: number) => ({ index, embedding: [/insomnia|lay awake/i.test(t) ? 2 : 0.1, ...Array.from({ length: 40 }, noise)] })) }));
  const many = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`Notes/${i}.md`, `Plain note ${i} on ${TECH[i % 10]}.`]));
  const { engine: e } = await engineFor({ ...many, "Journal/bad.md": "I lay awake until four." }, ON);
  const found = await likely("trouble with insomnia", e);
  expect(found[0]).toBe("Journal/bad.md");
  expect(found.length).toBeLessThan(8);
  const before = calls.length;
  await e.relevant("trouble with insomnia again", { mode: "keyword" });
  expect(calls).toHaveLength(before); // nothing is sent for running a report again
});

test("what a question asks for is read the way people write it", () => {
  const at = new Date(2026, 11, 28);
  const ask = (q: string) => {
    const { topics, spans, ...rest } = understand(q, ["Recipes", "Work", "Daily Notes"], at);
    return { about: topics.map((t) => t.words.join(" ")), spans: spans.map((s) => `${s.from} ${s.to}`), ...rest };
  };
  expect(ask("explain yesterday's entry")).toMatchObject({ spans: ["2026-12-27 2026-12-27"], one: true, about: [] });
  expect(ask("What did I decide on 8 November?")).toMatchObject({ spans: ["-11-08 -11-08"], one: false, about: [] });
  expect(ask("Everything since 8 November").spans).toEqual(["-11-08 9999-12-31"]);
  expect(ask("my recipes notes on bread")).toMatchObject({ folder: "recipes", about: ["bread"] });
  expect(ask("How is my work going?").folder).toBeNull();
});

test("ten thousand notes take well under a second", async () => {
  const { engine: big } = await engineFor(Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`N/${i}.md`, `Note ${i} about ${TECH[i % 10]} and ${COMMON[i % 7]} things.`])));
  const start = performance.now();
  await big.relevant("How did my view of docker and personal access change over the years?");
  expect(performance.now() - start).toBeLessThan(1500);
});
