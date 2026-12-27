import { expect, test } from "vitest";
import { choicesOf, linkName, menuAt, partsIn, periods, sayMenu, signsAt, type Sources } from "@/app/lib/link-menu";
import { buildNoteIndex } from "@/app/lib/note-index";
import type { NoteMeta } from "@/lib/engine/protocol";

const meta = (path: string, modifiedAt = "2026-12-01"): NoteMeta => ({ path, title: path, date: "2026-12-01", modifiedAt, sizeKB: 1, tags: [] });

function sources(paths: string[], more: Partial<Sources> = {}): Sources {
  return {
    notes: paths.map((p) => meta(p)), idx: buildNoteIndex("Vault", paths),
    facets: { folders: [{ path: "Work", notes: 4 }, { path: "Work/Clients", notes: 2 }], tags: [{ tag: "health", notes: 9 }, { tag: "health/sleep", notes: 3 }, { tag: "work", notes: 1 }] },
    files: [{ path: "Pictures/Boat.jpg", kind: "picture" }, { path: "Papers/Lease.pdf", kind: "pdf" }],
    chats: [{ id: "c1", title: "Last week in review", updatedAt: Date.now() }], reports: [{ id: "r1", title: "All decisions", createdAt: Date.now() }],
    prompts: [{ id: "p1", name: "Summarise", text: "Sum up", source: "own" }, { id: "p2", name: "Weekly review", text: "Week", source: "built-in" }],
    parts: () => null, ...more,
  };
}
/** Opens the list at the "|" in the text. */
function open(text: string, from: Sources, tokens: { start: number; end: number }[] = []) {
  const caret = text.indexOf("|");
  return menuAt(text.replace("|", ""), caret, tokens, from);
}
const labels = (text: string, from: Sources, tokens?: { start: number; end: number }[]) => choicesOf(open(text, from, tokens)).map((c) => c.label);
const titles = (text: string, from: Sources) => open(text, from)?.groups.map((g) => g.title);
const signs = (text: string, tokens?: { start: number; end: number }[]) => signsAt(text.replace("|", ""), text.indexOf("|"), tokens).map((s) => `${s.kind}:${s.query}`);

test("a sign counts where a word can start, and nowhere else", () => {
  expect(signs("see [[Road map|")).toEqual(["note:Road map"]);
  expect(signs("in @last we|")).toEqual(["any:last we"]);
  expect(signs("about #heal|")).toEqual(["tag:heal"]);
  expect(signs("(#heal|")).toEqual(["tag:heal"]);
  expect(signs("/wee|")).toEqual(["prompt:wee"]);
  expect(signs("|/wee")).toEqual([]);
  // an e-mail address, a Markdown heading, an anchor, a fraction, a closed link
  for (const text of ["write to ann@example|", "josé@mail|", "# |", "# Plan|", "## Plan|", "page#top|", "C#|", "a /wee|", "\n/wee|", "[[Road map]] and|", "me @ home|"])
    expect(signs(text), text).toEqual([]);
  expect(signsAt("[[Road map|the m", 16)).toEqual([]); // its other name
});

test("a sign belongs to its own line", () => {
  expect(signs("[[Road\nmap|")).toEqual([]);
  expect(signs("@last\nweek|")).toEqual([]);
  expect(signs("first line\n#wo|")).toEqual(["tag:wo"]);
  expect(signs("\n|")).toEqual([]);
});

test("a link that is there already doesn't open the list again", () => {
  const token = { start: 0, end: 10 }; // "@last week"
  expect(signs("@last week|", [token])).toEqual([]);
  expect(signs("@last week and then|", [token])).toEqual([]);
  expect(signs("@last wee|", [])).toEqual(["any:last wee"]);
  // a "#" inside a name isn't a tag
  expect(signs("@Work/No #1|", [{ start: 0, end: 11 }])).toEqual([]);
});

test("typing inside a closed link replaces all of it", () => {
  const text = "see [[Road|map]] now";
  const [sign] = signsAt(text.replace("|", ""), text.indexOf("|"));
  expect(text.replace("|", "").slice(sign.start, sign.end)).toBe("[[Roadmap]]");
});

test("notes come last edited first, then by what was typed", () => {
  const from = sources([], { notes: [meta("B.md"), meta("Work/Road map.md"), meta("A.md"), meta("Old/Notes on the road.md")] });
  expect(labels("[[|", from)).toEqual(["B", "Road map", "A", "Notes on the road"]);
  expect(titles("[[|", from)).toEqual(["Recently edited notes"]);
  expect(labels("[[road |", from)).toEqual(["Road map", "Notes on the road"]);
  expect(open("[[road and nothing else|", from)).toBeNull();
});

test("two notes with the same name can be told apart", () => {
  const from = sources(["Work/Plan.md", "Home/Plan.md"]);
  expect(choicesOf(open("[[plan|", from)).map((c) => c.hint)).toEqual(["Work", "Home"]);
});

test("accents match however the Mac stored them, and the real path is linked", () => {
  const stored = "Reis/Café Zoë.md".normalize("NFD");
  const from = sources([stored]);
  for (const typed of ["café", "café".normalize("NFD"), "zoë"]) {
    const [found] = choicesOf(open(`[[${typed}|`, from));
    expect(found.does).toEqual({ link: { kind: "note", path: stored } });
  }
  const parts = { headings: ["Menu"], blocks: [] };
  expect(labels("[[Café Zoë#|".normalize("NFC"), { ...from, parts: (p) => (p === stored ? parts : null) })).toEqual(["Menu"]);
});

test("names with brackets, #, quotes and emoji are found", () => {
  const from = sources(["C# notes.md", "Plan [old].md", 'The "big" one.md', "🌊 Sea.md"]);
  expect(labels("[[C# no|", from)).toEqual(["C# notes"]);
  expect(labels("[[Plan [ol|", from)).toEqual(["Plan [old]"]);
  expect(labels('[[the "big|', from)).toEqual(['The "big" one']);
  expect(labels("[[🌊|", from)).toEqual(["🌊 Sea"]);
});

test("headings and blocks come after the note's name", () => {
  const parts = { headings: ["Plan", "Plan > Goals", "Plan > Risks", "Later", "Later > Goals"], blocks: [{ id: "a1", text: "We chose oak" }] };
  const from = sources(["Road map.md"], { parts: () => parts });
  expect(labels("[[road map#|", from)).toEqual(["Plan", "Goals", "Risks", "Later", "Goals"]);
  const links = choicesOf(open("[[Road map#go|", from)).map((c) => c.does);
  // the note has two of them, so the headings above are needed
  expect(links).toEqual(["Plan > Goals", "Later > Goals"].map((heading) => ({ link: { kind: "note", path: "Road map.md", heading } })));
  expect(choicesOf(open("[[Road map#ris|", from))[0].does).toEqual({ link: { kind: "note", path: "Road map.md", heading: "Risks" } });
  expect(choicesOf(open("[[Road map#^|", from)).map((c) => [c.label, c.hint])).toEqual([["^a1", "We chose oak"]]);
  expect(open("[[Road map#^oak|", from)!.groups[0].title).toBe("Blocks in Road map");
  expect(open("[[Road map#nothing|", from)).toBeNull();
  expect(open("[[No such note#|", from)).toBeNull();
});

test("while the note is being read, the list says so", () => {
  const menu = open("[[Road map#|", sources(["Road map.md"]))!;
  expect(menu.reading).toBe("Road map.md");
  expect(sayMenu(menu)).toBe("Reading Road map");
});

test("headings in code aren't headings, and a block's id may stand below it", () => {
  const parts = partsIn("---\ntitle: x\n---\n# One\n\n```sh\n# not a heading\necho ^nope\n```\n\n- [ ] Call Ann ^call\n\nA whole paragraph.\n^below\n\n## Two\n\n## Two\n2^10 is a number\n");
  expect(parts.headings).toEqual(["One", "One > Two"]);
  expect(parts.blocks).toEqual([{ id: "call", text: "Call Ann" }, { id: "below", text: "A whole paragraph." }]);
  expect(partsIn("")).toEqual({ headings: [], blocks: [] });
});

test("@ lists everything in groups", () => {
  const from = sources(["Road map.md"]);
  expect(titles("@|", from)).toEqual(["Recently edited notes", "Folders", "Dates", "Tags", "Chats", "Reports", "Pictures and PDFs"]);
  expect(labels("@boat|", from)).toEqual(["Boat.jpg"]);
  expect(labels("@clients|", from)).toEqual(["Work/Clients"]);
  expect(labels("@all dec|", from)).toEqual(["All decisions"]);
  expect(open("@nobody here|", from)).toBeNull();
});

test("the exact name comes first, whatever it is", () => {
  const from = sources(["Last week.md", "Today's list.md"]);
  expect(labels("@today|", from)[0]).toBe("Today");
  expect(labels("@last week|", { ...from, notes: [] })).toEqual(["Last week", "Last week in review"]);
});

test("a word that isn't a note can still be followed by another sign", () => {
  const from = sources(["Road map.md"]);
  expect(labels("[[nothing like this @yester|", from)).toEqual(["Yesterday"]);
  expect(labels("/something #wor|", from)).toEqual(["#work"]);
});

test("a tag that is typed in full closes the list, unless there are longer ones", () => {
  const from = sources([]);
  expect(labels("#health|", from)).toEqual(["#health", "#health/sleep"]);
  expect(open("#work|", from)).toBeNull();
  expect(open("#1|", from)).toBeNull();
});

test("prompts end with a way to manage them", () => {
  const from = sources([]);
  expect(titles("/|", from)).toEqual(["Your prompts", "Built in", "Settings"]);
  expect(labels("/week|", from)).toEqual(["Weekly review", "Manage prompts"]);
  expect(labels("/manage|", from)).toEqual(["Manage prompts"]);
  expect(open("/Users/me|", from)).toBeNull();
  expect(labels("/|", sources([], { prompts: [] }))).toEqual(["Manage prompts"]);
});

test("an empty vault offers no notes, and still has dates", () => {
  const from = sources([], { facets: { folders: [], tags: [] }, files: [], chats: [], reports: [] });
  expect(open("[[|", from)).toBeNull();
  expect(open("#|", from)).toBeNull();
  expect(titles("@|", from)).toEqual(["Dates"]);
});

test("10,000 notes stay quick, and the list says how many it leaves out", () => {
  const notes = Array.from({ length: 10_000 }, (_, i) => meta(`Folder ${i % 90}/Note ${i} about boats.md`));
  const from = sources([], { notes, idx: buildNoteIndex("Vault", notes.map((n) => n.path)) });
  open("[[n|", from); // the first time prepares the names
  const start = performance.now();
  const menu = open("[[note b|", from)!;
  expect(performance.now() - start).toBeLessThan(150);
  expect(choicesOf(menu)).toHaveLength(50);
  expect(menu.groups[0].more).toBe(9950);
  expect(sayMenu(menu)).toBe("50 of 10,000 results shown, type to narrow down");
});

test("periods are whole weeks from Monday, and whole months", () => {
  const on = (day: string) => Object.fromEntries(periods(new Date(`${day}T10:00:00`)).map((p) => [p.label, [p.after, p.before]]));
  const monday = on("2026-12-28");
  expect(monday["today"]).toEqual(["2026-12-28", "2026-12-28"]);
  expect(monday["yesterday"]).toEqual(["2026-12-27", "2026-12-27"]);
  expect(monday["this week"]).toEqual(["2026-12-28", "2027-01-03"]);
  expect(monday["last week"]).toEqual(["2026-12-21", "2026-12-27"]);
  expect(monday["last month"]).toEqual(["2026-11-01", "2026-11-30"]);
  expect(monday["last 30 days"]).toEqual(["2026-11-29", "2026-12-28"]);
  expect(monday["this year"]).toEqual(["2026-01-01", "2026-12-31"]);
  const sunday = on("2027-01-03");
  expect(sunday["this week"]).toEqual(["2026-12-28", "2027-01-03"]);
  expect(sunday["last month"]).toEqual(["2026-12-01", "2026-12-31"]);
  expect(on("2028-02-29")["this month"]).toEqual(["2028-02-01", "2028-02-29"]);
});

test("every kind of link has a name", () => {
  expect(linkName({ kind: "note", path: "Work/Road map.md", heading: "Plan > Goals" })).toBe("Road map, Goals");
  expect(linkName({ kind: "note", path: "Work/Road map.md", block: "a1" })).toBe("Road map, ^a1");
  expect(linkName({ kind: "lines", path: "Diary.md", startLine: 12, endLine: 18, text: "" })).toBe("Diary, lines 12 to 18");
  expect(linkName({ kind: "lines", path: "Diary.md", startLine: 12, endLine: 12, text: "" })).toBe("Diary, line 12");
  expect(linkName({ kind: "file", path: "Pictures/Boat.jpg" })).toBe("Boat.jpg");
  expect(linkName({ kind: "kept", id: "k", attached: [] })).toBe("Nothing");
});
