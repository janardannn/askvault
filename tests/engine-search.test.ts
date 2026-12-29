import { beforeEach, expect, test, vi } from "vitest";
import { engineFor } from "./engine-fakes";
import { fuse, keywordQuery, toPages } from "@/lib/engine/search";

beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("nothing may use the network here");
  });
});
const TOPICS = "garden budget coffee invoice sleep reading client sprint music startup".split(" ");
const decoys = Object.fromEntries(
  Array.from({ length: 60 }, (_, i) => [
    `Area ${i % 6}/${TOPICS[i % 10]} ${i}.md`,
    `# ${TOPICS[i % 10]} ${i}\nNotes on ${TOPICS[(i + 3) % 10]}. ${i % 7 ? "" : "We should fix the docker file."} ${i % 5 ? "" : "Networking event on Friday."}`,
  ]),
);
const paths = (hits: { path: string }[]) => hits.map((h) => h.path);

test("a plainly worded query finds the right section first among 60 others", async () => {
  const { engine } = await engineFor({
    ...decoys,
    "Work/bridge.md": "# Bridge\n\nIntro.\n\n## Docker networking fix\nThe fix was to recreate the bridge; networking came back.\n",
  });
  const [top, ...rest] = await engine.search("docker fix networking");
  expect(top).toMatchObject({ path: "Work/bridge.md", startLine: 1, endLine: 6, via: ["keyword"] });
  expect(top.text).toContain("recreate the bridge");
  expect(rest.length).toBeGreaterThan(0);
  expect(top.score).toBeGreaterThan(rest[0].score);
  expect(paths(await engine.search("How did I fix the networking in docker?"))[0]).toBe("Work/bridge.md");
});

test("a match in the title or heading beats one in the text, and word endings don't matter", async () => {
  const { engine } = await engineFor({
    "a.md": "# Lunch\nWe talked about pricing for a while and pricing came up twice, pricing again.",
    "b.md": "# Pricing\nThree plans.",
    "c.md": "# Other\nNothing here.",
  });
  expect(paths(await engine.search("price"))).toEqual(["b.md", "a.md"]);
});

test("sections with every word, or the exact phrase, come first", async () => {
  const { engine } = await engineFor({
    "one.md": "rust rust rust rust belt",
    "all.md": "The belt had some old rust and a buckle near the river.",
    "phrase.md": "A long walk by the river to see the rust belt factories in the rain today.",
    "none.md": "Something else.",
  });
  expect(paths(await engine.search("rust belt river"))[0]).not.toBe("one.md");
  expect(paths(await engine.search("rust belt factories"))[0]).toBe("phrase.md");
});

test("symbols never break a search", async () => {
  const { engine } = await engineFor({
    "cpp.md": "Moving the parser to C++ this week.", "c.md": "Vitamin C and a C major chord.",
    "sale.md": "50% off, see #deals", "tags.md": "---\ntags: [deals]\n---\nCoupons", "quote.md": 'He said "never again".',
  });
  for (const q of ['"', '""', "*", "AND", "OR NOT", "NEAR(a b)", "a AND", "(", "path:x", "^x", "-", "a*", "{title}:x", "\\", "%", "_", "'", ";--"])
    await expect(engine.search(q), q).resolves.toBeInstanceOf(Array);
  expect(await engine.search("")).toEqual([]);
  expect(await engine.search("   \n")).toEqual([]);
  expect(paths(await engine.search("c++"))[0]).toBe("cpp.md");
  expect(paths(await engine.search("#deals")).sort()).toEqual(["sale.md", "tags.md"]);
  expect(paths(await engine.search("50%"))[0]).toBe("sale.md");
  expect(paths(await engine.search('"never again"'))[0]).toBe("quote.md");
  expect(await engine.search("100%zz")).toEqual([]);
  // a whole page pasted into the box
  await expect(engine.search("next.js c++ a-b the vitamin ".repeat(3000))).resolves.toBeInstanceOf(Array);
});

test("falls back to plain text when no whole word matches", async () => {
  const { engine } = await engineFor({
    "log.md": "Error code XJ9-ABCDEF in the log", "jp.md": "# 京都\n春の京都旅行について書いた。桜がきれいだった。", "hi.md": "आज बाज़ार में हिन्दी किताब मिली", "x.md": "Nothing",
  });
  expect(paths(await engine.search("ABCD"))).toEqual(["log.md"]);
  expect(paths(await engine.search("京都旅行"))[0]).toBe("jp.md");
  expect(paths(await engine.search("桜の旅行はどうだった"))[0]).toBe("jp.md");
  expect(paths(await engine.search("हिन्दी"))).toEqual(["hi.md"]);
  expect(await engine.search("zebra")).toEqual([]);
});

test("one long note can't crowd out the rest", async () => {
  const long = Array.from({ length: 12 }, (_, i) => `## Part ${i}\n${"budget planning details and more ".repeat(20)}`).join("\n");
  const { engine } = await engineFor({ "long.md": `# Budget\n${long}`, "short.md": "A budget line.", "other.md": "x" });
  const hits = await engine.search("budget planning", { limit: 10 });
  expect(hits.filter((h) => h.path === "long.md")).toHaveLength(3);
  expect(paths(hits)).toContain("short.md");
  expect(await engine.search("budget", { limit: 1 })).toHaveLength(1);
});

test("filters narrow every kind of search, however low the match ranks", async () => {
  const many = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`Noise/${i}.md`, "# Standup\nstandup standup"]));
  const { engine } = await engineFor({
    ...many,
    "Work/Team/a.md": "---\ntags: [team/core, urgent]\ndate: 2024-03-10\n---\nlong text that mentions the standup once among many other words",
    "Work Old/b.md": "---\ntags: team\ndate: 2023-01-01\n---\nstandup",
    "📁 Files/c.md": "---\ndate: 2024-03-31\n---\nstandup",
  });
  const find = async (filters: object) => paths(await engine.search("standup", { filters, limit: 50 })).sort();
  expect(await find({ folder: "Work" })).toEqual(["Work/Team/a.md"]);
  for (const folder of ["/work/team/", "./Work/Team", "Work/Team//"]) expect(await find({ folder })).toEqual(["Work/Team/a.md"]);
  expect((await find({ folder: "/" })).length).toBe(50);
  expect(await find({ folder: "📁 Files" })).toEqual(["📁 Files/c.md"]);
  expect(await find({ folder: "Nope" })).toEqual([]);
  expect(await find({ tags: ["#Team"] })).toEqual(["Work Old/b.md", "Work/Team/a.md"]);
  expect(await find({ tags: ["team", "urgent"] })).toEqual(["Work/Team/a.md"]);
  expect(await find({ after: "2024-03-10", before: "2024-03-31" })).toEqual(["Work/Team/a.md", "📁 Files/c.md"]);
  expect(await find({ after: "2024-03", before: "2024-03", folder: "Work" })).toEqual(["Work/Team/a.md"]);
  await expect(find({ after: "last week" })).rejects.toThrow(/YYYY-MM-DD/);
  expect(await engine.findExact("standup", { folder: "Work" })).toMatchObject({ matches: 1, notes: 1 });
});

test("find_exact counts every match, whatever the case, and lists the first 100", async () => {
  const { engine } = await engineFor({
    "a.md": Array.from({ length: 150 }, () => "Rent rent").join("\r\n"),
    "b.md": "---\nkind: RENT\n---\nÉcole école ECOLE", "c.md": "x".repeat(5000) + " rent " + "y".repeat(5000),
  });
  const r = await engine.findExact("rent");
  expect(r).toMatchObject({ matches: 302, notes: 3 });
  expect(r.hits).toHaveLength(100);
  expect(r.hits.slice(0, 3).map((h) => h.line)).toEqual([1, 2, 3]);
  expect((await engine.findExact("RENT", { folder: "nope" })).matches).toBe(0);
  expect((await engine.findExact("école")).matches).toBe(2);
  const long = (await engine.findExact("rent y")).hits[0];
  expect(long.text).toContain("rent y");
  expect(long.text.length).toBeLessThan(400);
  expect(await engine.findExact("  ")).toEqual({ matches: 0, notes: 0, hits: [] });
});

test("list_notes sorts, pages and always gives the true total", async () => {
  const { engine, vault } = await engineFor(
    Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`N/${String(i).padStart(3, "0")}.md`, "x".repeat(i)])),
  );
  vault.write("N/005.md", "newest", 1_800_000_000_000);
  vault.write("Diary/2020-01-01.md", "---\ntags: b, a\n---\n# Then", 1_700_000_000_000);
  await engine.sync();
  const all = await engine.listNotes({ sort: "path", limit: 500 });
  expect(all.total).toBe(131);
  expect(all.notes).toHaveLength(100);
  expect((await engine.listNotes({ sort: "path", limit: 100, offset: 100 })).notes).toHaveLength(31);
  expect((await engine.listNotes({ sort: "modified", limit: 1 })).notes[0].path).toBe("N/005.md");
  expect((await engine.listNotes({ sort: "size", limit: 1 })).notes[0].path).toBe("N/129.md");
  const old = await engine.listNotes({ before: "2020-12-31" });
  expect(old.total).toBe(1);
  expect(old.notes[0]).toMatchObject({ path: "Diary/2020-01-01.md", title: "Then", date: "2020-01-01", tags: ["a", "b"] });
  expect(old.notes[0].modifiedAt).toBe("2023-11-14T22:13:20.000Z");
});

test("related notes: links, backlinks, then similar ones", async () => {
  const { engine } = await engineFor({
    ...decoys,
    "Trips/Lisbon.md": "# Lisbon\nSee [[Packing list]] and [[Trips/Food|food]] and [[Missing]].\nTram 28, pastel de nata, Alfama hills.",
    "Trips/Packing list.md": "socks", "Trips/Food.md": "eat", "Archive/Food.md": "old",
    "Journal/Day.md": "Back from [[lisbon#Tram]]!", "Trips/Porto.md": "# Porto\nPastel de nata again, hills and a tram like Alfama.",
  });
  const related = await engine.related("Trips/Lisbon.md");
  expect(related.slice(0, 3)).toEqual([
    { path: "Trips/Food.md", title: "Food", why: "links to" },
    { path: "Trips/Packing list.md", title: "Packing list", why: "links to" },
    { path: "Journal/Day.md", title: "Day", why: "linked from" },
  ]);
  expect(related[3]).toEqual({ path: "Trips/Porto.md", title: "Porto", why: "similar" });
  expect((await engine.related("Trips/Food.md")).filter((r) => r.why === "linked from").map((r) => r.path)).toEqual(["Trips/Lisbon.md"]);
  expect((await engine.related("Archive/Food.md")).filter((r) => r.why === "linked from")).toEqual([]);
  await expect(engine.related("Nope.md")).rejects.toThrow(/Nope\.md/);
});

test("facets count folders with everything below them, and tags with their children", async () => {
  const { engine } = await engineFor({ "a.md": "#x", "W/b.md": "#x/y", "W/T/c.md": "#x #z", "W/T/d.md": "" });
  expect(await engine.facets()).toEqual({
    folders: [{ path: "W", notes: 3 }, { path: "W/T", notes: 2 }],
    tags: [{ tag: "x", notes: 3 }, { tag: "x/y", notes: 1 }, { tag: "z", notes: 1 }],
  });
});

test("read_note reads the live file in pages that join back exactly", async () => {
  const text = Array.from({ length: 900 }, (_, i) => `Line ${i} with some words in it`).join("\r\n") + "\n" + "z".repeat(30_000);
  const { engine, vault } = await engineFor({ "Big.md": text, "Plan.md": "# Plan\nintro\n## Decisions\none\n### Why\ntwo\n## Risks\nthree" });
  const first = await engine.readNote("Big.md");
  expect(first.pages).toBeGreaterThan(3);
  let joined = "";
  for (let page = 1; page <= first.pages; page++) joined += (await engine.readNote("Big.md", { page })).content;
  expect(joined).toBe(text);
  expect(first.content).toMatch(/\n$/);

  vault.write("Plan.md", vault.files.get("Plan.md")!.text.replace("two", "two, edited just now"));
  expect((await engine.readNote("Plan.md", { heading: "Plan > Decisions" })).content.trim()).toBe("## Decisions\none\n### Why\ntwo, edited just now");
  expect((await engine.readNote("Plan.md", { heading: "risks" })).content).toBe("## Risks\nthree");
  await expect(engine.readNote("Plan.md", { heading: "Budget" })).rejects.toThrow(/Decisions/);
});

test("read_note refuses anything outside the vault or left out of it", async () => {
  const { engine } = await engineFor({ "a.md": "x", "Private/b.md": "x", ".obsidian/c.md": "x", "d.txt": "x", "Work/Road map.md": "ok" });
  await engine.configure({ excluded: ["Private"], embedding: null });
  for (const p of ["../a.md", "Work/../Private/b.md", "Work/./../a.md", "", "/", "Work"]) await expect(engine.readNote(p), p).rejects.toThrow();
  await expect(engine.readNote("Private/b.md")).rejects.toThrow(/left out/);
  await expect(engine.readNote("private/B.md")).rejects.toThrow();
  await expect(engine.readNote(".obsidian/c.md")).rejects.toThrow();
  await expect(engine.readNote("d.txt")).rejects.toThrow(/Markdown/);
  await expect(engine.readNote("gone.md")).rejects.toThrow(/gone\.md/);
  // close enough to be sure what was meant
  expect((await engine.readNote("work/road map")).path).toBe("Work/Road map.md");
});

test("rankings merge by position, so agreement wins", () => {
  const merged = fuse([[1, 2, 3], [3, 4]]);
  expect([...merged].sort((a, b) => b[1] - a[1]).map(([id]) => id)[0]).toBe(3);
  expect(merged.get(1)).toBeGreaterThan(merged.get(2)!);
});

test("filler words are dropped from a query unless they are all there is", () => {
  expect(keywordQuery("where did I write about the boiler")!.words).toEqual(["write", "boiler"]);
  expect(keywordQuery("to be or not to be")!.words).toContain("be");
  expect(keywordQuery("?!")).toBeNull();
});

test("pages join back to the same text, and a line of millions of characters doesn't hold anything up", () => {
  const picture = `Before.\n![x](data:image/png;base64,${"iVBORw0KGgo".repeat(400_000)})\nAfter.`;
  const mixed = Array.from({ length: 3_000 }, (_, i) => "word ".repeat(i % 90)).join("\n");
  for (const text of ["", "One line", mixed, picture]) expect(toPages(text).join("")).toBe(text);
  for (const page of toPages(mixed).slice(0, -1)) expect(page.endsWith("\n")).toBe(true);
  const began = performance.now();
  for (let i = 0; i < 20; i++) toPages(picture);
  expect(performance.now() - began).toBeLessThan(2_000); // each once took over half a second
});
