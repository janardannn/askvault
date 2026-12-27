import { expect, test } from "vitest";
import { buildNoteIndex } from "@/app/lib/note-index";
import { blockIn, embeddedIn, keyOf, linkedPaths, linksInText, linksOf, notesFor, notesIn, onlyLinked, tokenFor, tokensIn } from "@/lib/attach/links";
import type { Attached, AttachedNote, AttachedPicture, Link, Linked } from "@/lib/attach/types";
import type { Engine, Facets } from "@/lib/engine/protocol";
import { engineFor } from "./engine-fakes";

const PATHS = [
  "Roadmap.md", "Work/Plan.md", "Home/Plan.md", "Work/Clients/Acme.md", "Work/C# notes.md", "Drafts/a [draft].md",
  "People/Zoë.md", "People/Cafe\u0301.md", "Log/🚀 Launch.md", "Reading/What is \"done\"?.md",
];
const idx = buildNoteIndex("V", PATHS);
const facets: Facets = {
  folders: [],
  tags: ["health", "health/sleep", "work", "café", "健康", "c++", "a"].map((tag) => ({ tag, notes: 1 })),
};
const pick = (link: Link): Linked => ({ key: keyOf(link), link, token: tokenFor(link, idx) ?? undefined });
const note = (path: string, more: object = {}): Link => ({ kind: "note", path, ...more });
const found = (text: string, chosen: Linked[] = []) => linksInText(text, chosen, idx, facets);
/** Only what the links lead to, and the text that stands for each. */
const named = (text: string, chosen?: Linked[]) =>
  found(text, chosen).map(({ link, token }) => {
    expect(text).toContain(token);
    return link.kind === "note" ? [link.path, link.heading ?? link.block].filter(Boolean).join("#") : link.kind === "tag" ? `#${link.tag}` : link.kind;
  });

// ---- tokens --------------------------------------------------------------------

test("a note is called by its name, and by its path when another has the same name", () => {
  expect(tokenFor(note("Work/Clients/Acme.md"), idx)).toBe("[[Acme]]");
  expect(tokenFor(note("Work/Plan.md"), idx)).toBe("[[Work/Plan]]");
  expect(tokenFor(note("Work/Plan.md"), null)).toBe("[[Work/Plan]]");
  expect(tokenFor(note("Roadmap.md", { heading: "Decisions" }), idx)).toBe("[[Roadmap#Decisions]]");
  expect(tokenFor(note("Roadmap.md", { heading: "2026 > Decisions" }), idx)).toBe("[[Roadmap#2026#Decisions]]");
  expect(tokenFor(note("Roadmap.md", { block: "a1-b2" }), idx)).toBe("[[Roadmap#^a1-b2]]");
});

test("everything from the list has a token, and what only shows above the box has none", () => {
  expect(tokenFor({ kind: "folder", folder: "Work/Clients" }, idx)).toBe("@Work/Clients");
  expect(tokenFor({ kind: "tag", tag: "health" }, idx)).toBe("#health");
  expect(tokenFor({ kind: "dates", label: "last week", after: "2026-12-14", before: "2026-12-20" }, idx)).toBe("@last week");
  expect(tokenFor({ kind: "chat", id: "1", title: "Boat\n berths " }, idx)).toBe("@“Boat berths”");
  expect(tokenFor({ kind: "report", id: "1", title: "" }, idx)).toBe("@“Untitled”");
  expect(tokenFor({ kind: "file", path: "Attachments/photo.jpg" }, idx)).toBe("@photo.jpg");
  expect(tokenFor({ kind: "lines", path: "Roadmap.md", startLine: 1, endLine: 2, text: "x" }, idx)).toBeNull();
  expect(tokenFor({ kind: "dropped", id: "1", file: new File([], "x.txt") }, idx)).toBeNull();
  expect(tokenFor({ kind: "kept", id: "1", attached: [] }, idx)).toBeNull();
});

test("the token of every note leads back to that note", () => {
  for (const path of PATHS)
    for (const place of [{}, { heading: "Goals" }, { heading: "Goals > Next" }, { block: "x1" }]) {
      const link = note(path, place);
      const [back, ...rest] = found(`About ${tokenFor(link, idx)}: why?`);
      expect(back.link, path).toEqual(link);
      expect(back.key).toBe(keyOf(link));
      expect(rest).toEqual([]);
    }
});

test("two links to the same thing have the same key, whatever they are called", () => {
  expect(keyOf(note("a.md", { more: true }))).toBe(keyOf(note("a.md")));
  expect(keyOf({ kind: "note", heading: "x", path: "a.md" })).toBe(keyOf({ kind: "note", path: "a.md", heading: "X" }));
  expect(keyOf({ kind: "chat", id: "1", title: "Old" })).toBe(keyOf({ kind: "chat", id: "1", title: "New" }));
  expect(keyOf({ kind: "dates", label: "last week", after: "2026-01-01" })).toBe(keyOf({ kind: "dates", label: "this year", after: "2026-01-01" }));
  const all: Link[] = [note("a.md"), note("a.md", { heading: "x" }), note("a.md", { block: "x" }), { kind: "file", path: "a.md" }, { kind: "folder", folder: "a.md" }, { kind: "tag", tag: "a.md" }];
  expect(new Set(all.map(keyOf)).size).toBe(all.length);
});

// ---- links in the text ------------------------------------------------------------

test("links typed or pasted by hand count when they lead to a note", () => {
  expect(named("Is [[Roadmap]] or [[work/plan]] newer?")).toEqual(["Roadmap.md", "Work/Plan.md"]);
  expect(named("[[Roadmap#Decisions]] [[Roadmap#2026#May]] [[Roadmap#^a1]]")).toEqual(["Roadmap.md#Decisions", "Roadmap.md#2026 > May", "Roadmap.md#a1"]);
  expect(named("![[Acme|the client]] and [[Clients/Acme.md]]")).toEqual(["Work/Clients/Acme.md"]);
  expect(found("see ![[Acme|the client]] now")[0].token).toBe("![[Acme|the client]]");
  expect(named("[[C# notes]] [[C# notes#Setup]] [[a [draft]]] [[🚀 Launch]] [[What is \"done\"?]]")).toEqual([
    "Work/C# notes.md", "Work/C# notes.md#Setup", "Drafts/a [draft].md", "Log/🚀 Launch.md", "Reading/What is \"done\"?.md",
  ]);
  // accents can be stored in two ways
  expect(named("[[Zoe\u0308]] [[Caf\u00e9]]")).toEqual(["People/Zoë.md", "People/Cafe\u0301.md"]);
});

test("what leads nowhere, or could mean several notes, isn't a link", () => {
  expect(named("[[Nope]] [[]] [[ ]] [[#Decisions]] [[|x]] [[Plan]] [[Roadmap [Roadmap]] [[Road\nmap]] ]] [[")).toEqual([]);
  // still being typed, with another link after it
  expect(named("[[Road and [[Acme]]")).toEqual(["Work/Clients/Acme.md"]);
  expect(linksInText("[[Roadmap]] #health", [], null, { folders: [], tags: [] })).toEqual([]);
});

test("tags typed by hand count when they exist, the longest one first", () => {
  expect(named("#health and #Health/Sleep, (#work) #CAFE\u0301!")).toEqual(["#health", "#health/sleep", "#work", "#café"]);
  expect(named("#healthy #health-log #health/new #nope # #123 ##health me#health a/#health")).toEqual([]);
  expect(named("#health's #work/ #c++.")).toEqual(["#health", "#work", "#c++"]);
  expect(named("https://x.y/#health [x](#health) [see #work](y) [[Nope #health]] www.x.y/a?b=#work")).toEqual([]);
  // no spaces between words
  expect(named("私の#健康について")).toEqual(["#健康"]);
});

test("tokens from the list count while they are in the text, and not inside longer words", () => {
  const [work, clients, week, photo] = [
    pick({ kind: "folder", folder: "Work" }), pick({ kind: "folder", folder: "Work/Clients" }),
    pick({ kind: "dates", label: "last week", after: "2026-12-14" }), pick({ kind: "file", path: "x/photo.jpg" }),
  ];
  const all = [work, clients, week, photo];
  expect(found("@Work/Clients, @last week", all)).toEqual([clients, week]);
  expect(found("@photo.jpg: from @Work or @Work/Clients?", all)).toEqual([photo, work, clients]);
  expect(found("me@Work @Workshop @last weekend @Work/Other https://x.y/@Work", all)).toEqual([]);
  expect(found("@work", all)).toEqual([]);
  const japan = pick({ kind: "folder", folder: "仕事" });
  expect(found("@仕事について", [japan])).toEqual([japan]);
});

test("a chosen link wins over what its text would mean by hand, and each link comes once", () => {
  const more = pick(note("Roadmap.md", { more: true }));
  expect(found("[[Roadmap]] and [[Roadmap]] again", [more])).toEqual([more]);
  // written differently, it is still the same link
  expect(found("![[roadmap|the plan]]", [more])).toEqual([{ ...more, token: "![[roadmap|the plan]]" }]);
  // the name was the only one when this was chosen
  const exact: Linked = { ...pick(note("Home/Plan.md")), token: "[[Plan]]" };
  expect(found("[[Plan]]", [exact])).toEqual([exact]);
  const gone: Linked = { key: "gone", link: note("Old/Gone.md"), token: "[[Gone]]" };
  expect(found("[[Gone]]", [gone])).toEqual([gone]);
  const tag = pick({ kind: "tag", tag: "just made" });
  expect(found("no text for it", [tag, more, { key: "k", link: { kind: "kept", id: "k", attached: [] } }])).toEqual([]);
});

test("a title can hold links of its own", () => {
  const chat = pick({ kind: "chat", id: "1", title: "About [[Roadmap]] and #health" });
  expect(found("Go on with @“About [[Roadmap]] and #health” and #work", [chat]).map((l) => l.key)).toEqual([chat.key, keyOf({ kind: "tag", tag: "work" })]);
});

test("two chats with the same title are told apart by their order", () => {
  const [a, b] = ["1", "2"].map((id) => pick({ kind: "chat", id, title: "Weekly" }));
  expect(found("@“Weekly” and @“Weekly”", [a, b])).toEqual([a, b]);
  // the first was taken out again
  expect(found("@“Weekly”", [a, b])).toEqual([b]);
});

test("the places of the links are found for the marks behind the text", () => {
  const text = "![[Roadmap|x]] then [[roadmap]], #Health and #health, [[Nope]] @Work";
  const links = found(text, [pick({ kind: "folder", folder: "Work" })]);
  const spots = tokensIn(text, links);
  expect(spots.map((s) => text.slice(s.start, s.end))).toEqual(["![[Roadmap|x]]", "[[roadmap]]", "#Health", "#health", "@Work"]);
  expect(spots.map((s) => s.key)).toEqual([links[0].key, links[0].key, links[1].key, links[1].key, links[2].key]);
  expect(tokensIn("", links)).toEqual([]);
});

test("a long text and a large vault stay quick", () => {
  const many = buildNoteIndex("V", Array.from({ length: 10_000 }, (_, i) => `Folder ${i % 50}/Note ${i}.md`));
  const tags = { folders: [], tags: Array.from({ length: 2000 }, (_, i) => ({ tag: `tag${i}`, notes: 1 })) };
  linksInText("[[Note 1]] #tag1", [], many, tags);
  const start = performance.now();
  const text = `${"[[".repeat(2000)} ${"#tag5 [[Note 7]] https://a.b/c#d ".repeat(1000)} ${"[".repeat(5000)} ${"#".repeat(5000)}`;
  expect(linksInText(text, [], many, tags).map((l) => l.token)).toEqual(["#tag5", "[[Note 7]]"]);
  expect(performance.now() - start).toBeLessThan(1500);
});

// ---- back into the box ----------------------------------------------------------------

const sent = (path: string, more: Partial<AttachedNote> = {}): AttachedNote => ({ kind: "note", title: path, path, text: "x", tokens: 1, ...more });
const page = (n: number, more: Partial<AttachedPicture> = {}): AttachedPicture => ({ kind: "picture", title: "scan.pdf", page: n, url: "data:image/jpeg;base64,AA==", width: 1, height: 1, tokens: 1, ...more });

test("an edited question gets its links back", () => {
  const links: Link[] = [
    note("Roadmap.md"), note("Work/Plan.md", { heading: "Goals" }), note("Work/Plan.md", { block: "b1" }),
    { kind: "folder", folder: "Work" }, { kind: "tag", tag: "health" }, { kind: "dates", label: "last week", after: "2026-12-14", before: "2026-12-20" },
    { kind: "chat", id: "c", title: "Boats" }, { kind: "report", id: "r", title: "Costs" },
  ];
  const group = (title: string, filters: object): Attached => ({ kind: "group", title, tokens: 1, notes: 1, filters });
  const attached: Attached[] = [
    sent("Roadmap.md"), sent("Work/Plan.md", { heading: "Goals" }), sent("Work/Plan.md", { block: "b1", startLine: 3, endLine: 4 }),
    group("Work", { folder: "Work" }), group("#health", { tags: ["health"] }), group("last week", { after: "2026-12-14", before: "2026-12-20" }),
    { kind: "chat", id: "c", title: "Boats", text: "x", tokens: 1 }, { kind: "report", id: "r", title: "Costs", text: "x", tokens: 1 },
  ];
  const back = linksOf(attached.map((a, i) => ({ ...a, token: tokenFor(links[i], idx)! })));
  expect(back).toEqual(links.map(pick));
  // and the text finds them again
  expect(linksInText(back.map((l) => l.token).join(" "), back, idx, facets)).toEqual(back);
  expect(linksOf([sent("a.md", { startLine: 3, endLine: 5, text: "chosen" })])).toEqual([
    { key: expect.any(String), link: { kind: "lines", path: "a.md", startLine: 3, endLine: 5, text: "chosen" } },
  ]);
});

test("what came along isn't linked itself, and vault files are read again", () => {
  const back = linksOf([
    sent("Roadmap.md", { token: "[[Roadmap]]" }), sent("Other.md", { via: "Roadmap.md" }), page(1, { path: "in/a.pdf", via: "Roadmap.md" }),
    page(1, { path: "x/scan.pdf", token: "@scan.pdf" }), page(2, { path: "x/scan.pdf", token: "@scan.pdf" }),
    { kind: "document", title: "b.pdf", path: "x/b.pdf", text: "x", tokens: 1 },
  ]);
  expect(back.map((l) => l.link)).toEqual([note("Roadmap.md", { more: true }), { kind: "file", path: "x/scan.pdf" }, { kind: "file", path: "x/b.pdf" }]);
  expect(back[1].token).toBe("@scan.pdf");
});

test("files from outside the vault are kept, one link for each", () => {
  const text: Attached = { kind: "document", title: "a.txt", text: "x", tokens: 1 };
  const photo = page(0, { title: "photo.png", page: undefined });
  const back = linksOf([page(1), page(2), page(1), text, photo, photo]);
  expect(back.map(({ link }) => link.kind === "kept" && link.attached)).toEqual([[page(1), page(2)], [page(1)], [text], [photo], [photo]]);
  expect(new Set(back.map((l) => l.key)).size).toBe(5);
  expect(back.every((l) => !l.token)).toBe(true);
  expect(linksOf([])).toEqual([]);
});

// ---- only what I linked ---------------------------------------------------------------

test("a linked period narrows folders and tags, and counts alone without them", () => {
  const group = (filters: object): Attached => ({ kind: "group", title: "x", tokens: 1, notes: 1, filters });
  const [work, tag, week, may] = [group({ folder: "Work" }), group({ tags: ["a"] }), group({ after: "2026-12-14", before: "2026-12-20" }), group({ after: "2026-05-01", before: "2026-05-31" })];
  const pieces = [sent("a.md"), sent("b.md", { via: "a.md" }), sent("a.md", { heading: "x" }), page(1)];
  expect(linkedPaths(pieces)).toEqual(["a.md", "b.md"]);
  expect(onlyLinked(pieces)).toEqual({ oneOf: [{ paths: ["a.md", "b.md"] }] });
  expect(onlyLinked([sent("a.md"), work, week, tag])).toEqual({
    oneOf: [{ paths: ["a.md"] }, { folder: "Work", after: "2026-12-14", before: "2026-12-20" }, { tags: ["a"], after: "2026-12-14", before: "2026-12-20" }],
  });
  expect(onlyLinked([week, may])).toEqual({ oneOf: [{ paths: [] }, { after: "2026-12-14", before: "2026-12-20" }, { after: "2026-05-01", before: "2026-05-31" }] });
  expect(onlyLinked([work, week, may]).oneOf).toHaveLength(3);
  expect(onlyLinked([])).toEqual({ oneOf: [{ paths: [] }] });
});

// ---- what a note links to ---------------------------------------------------------------

test("the links in a note are found the way Obsidian reads them", () => {
  const text = [
    "---", 'related: "[[Acme]]"', "---", "See [[Plan]] and ![[Roadmap#Goals]], [[Roadmap#Goals|again]].",
    "[the plan](../Home/Plan.md#Next%20steps) [web](https://x.y/Roadmap.md) [[Nope]] [[Zoe\u0308#^b1]]",
    "`[[C# notes]]`", "```", "[[🚀 Launch]]", "```", "| [[Acme\\|client]] | [[Work/Here]] |",
  ].join("\n");
  expect(notesIn(text, "Work/Here.md", idx)).toEqual([
    note("Work/Clients/Acme.md"), note("Work/Plan.md"), note("Roadmap.md", { heading: "Goals" }),
    note("Home/Plan.md", { heading: "Next steps" }), note("People/Zoë.md", { block: "b1" }),
  ]);
  // all of a note has every part of it
  expect(notesIn("[[Roadmap#Goals]] [[Roadmap]] [[Roadmap#^x]]", "a.md", idx)).toEqual([note("Roadmap.md")]);
  expect(notesIn("[[Roadmap]]", "a.md", null)).toEqual([]);
});

test("embedded pictures and PDFs are found, and links to them aren't embeds", () => {
  expect(embeddedIn("![[a b.png|200]] ![](<x/c (1).jpg>) ![d](x/d%20e.webp \"Title\") ![[scan.pdf#page=3]] [[no.png]] ![[Note]] ![](https://x.y/z.png) ![[a b.png]]")).toEqual([
    "a b.png", "x/c (1).jpg", "x/d e.webp", "scan.pdf",
  ]);
});

test("a block is the paragraph, item, table or code that ends with its id", () => {
  const text = [
    "# Title", "First line", "second line ^para", "", "- one", "- two ^item", "  - below two", "  more of it", "- three", "",
    "| a | b |", "|---|---|", "| 1 | 2 |", "", "^table", "", "> quoted", "> words ^quote", "", "```", "x = 1 ^para", "", "y = 2", "```", "^code",
    "Text", "## Last ^head", "1. first", "2. second", "^list", "", "ends ^my-id  ",
  ].join("\n");
  const at = (id: string) => blockIn(text, id);
  expect(at("para")).toEqual({ text: "First line\nsecond line", startLine: 2, endLine: 3 });
  expect(at("ITEM")).toEqual({ text: "- two\n  - below two\n  more of it", startLine: 6, endLine: 8 });
  expect(at("table")?.text).toBe("| a | b |\n|---|---|\n| 1 | 2 |");
  expect(at("quote")?.text).toBe("> quoted\n> words");
  expect(at("code")?.text).toBe("```\nx = 1 ^para\n\ny = 2\n```");
  expect(at("head")?.text).toBe("## Last");
  expect(at("list")?.text).toBe("1. first\n2. second");
  expect(at("my-id")?.text).toBe("ends");
  expect(at("nope")).toBeNull();
  expect(at("m.*")).toBeNull();
  expect(blockIn("---\ntags: x\n---\nHello ^a", "a")).toEqual({ text: "Hello", startLine: 4, endLine: 4 });
  expect(blockIn("^a", "a")).toBeNull();
});

// ---- thorough mode ------------------------------------------------------------------------

test("thorough mode gets every note the links cover, each once", async () => {
  const files: Record<string, string> = {
    "Home.md": "[[Work/n1]] [[Home2]] [[Gone]]", "Home2.md": "x", "Tagged.md": "---\ndate: 2024-05-02\n---\n#health", "Old.md": "---\ndate: 2020-01-01\n---\n#health",
  };
  for (let i = 0; i < 230; i++) files[`Work/n${i}.md`] = "---\ndate: 2024-05-01\n---\nx";
  const { engine } = await engineFor(files);
  const index = buildNoteIndex("V", Object.keys(files));
  const covered = (...links: Link[]) => notesFor(links.map((link) => ({ key: keyOf(link), link })), engine as unknown as Engine, index);
  expect(await covered(note("Home.md", { more: true }), note("Home.md", { heading: "x" }), note("Vanished.md", { more: true }))).toEqual(["Home.md", "Work/n1.md", "Home2.md", "Vanished.md"]);
  expect(await covered({ kind: "folder", folder: "Work" }, note("Work/n5.md"))).toHaveLength(230);
  const may: Link = { kind: "dates", label: "May", after: "2024-05-02", before: "2024-05-31" };
  expect(await covered({ kind: "tag", tag: "health" })).toEqual(["Old.md", "Tagged.md"]);
  expect(await covered({ kind: "tag", tag: "health" }, may)).toEqual(["Tagged.md"]);
  expect(await covered(may)).toEqual(["Tagged.md"]);
  expect(await covered({ kind: "file", path: "a.png" }, { kind: "chat", id: "1", title: "x" })).toEqual([]);
});
