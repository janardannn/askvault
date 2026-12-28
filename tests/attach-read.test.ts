// @vitest-environment jsdom
/** From links to text that fits, and what the message box gets to know about it. */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NoteIndexContext } from "@/app/components/chat/NoteLinks";
import { buildNoteIndex } from "@/app/lib/note-index";
import { keyOf } from "@/lib/attach/links";
import { readPicture } from "@/lib/attach/pictures";
import { readLinks, type Read, type ReadFrom } from "@/lib/attach/resolve";
import type { Attached, AttachedNote, AttachedPicture, Link, Linked } from "@/lib/attach/types";
import type { StoredChat } from "@/lib/chats";
import { report as reportOf } from "./storage-samples";
import { refreshCatalog, resetCatalogForTests } from "@/lib/catalog";
import { countTokens } from "@/lib/engine/parse";
import type { Engine } from "@/lib/engine/protocol";
import type { Workspace } from "@/lib/workspace";
import { useLinked, type LinkedNow } from "@/lib/use-linked";
import { WorkspaceContext } from "@/lib/use-workspace";
import { engineFor } from "./engine-fakes";
import { createFakeFiles, createFakeWorkspace } from "./fake-workspace";
import { freeModel, stubOpenRouter } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Chrome's own parts are missing here. A file says what is in it: "scan 5" is a PDF of five scanned pages, "bad" can't be opened. */
vi.mock("@/lib/attach/pictures", async (original) => ({
  ...(await original<typeof import("@/lib/attach/pictures")>()),
  readPicture: vi.fn(async (file: File, name: string) => {
    if ((await file.text()) === "bad") throw new Error(`"${name}" can't be opened as a picture.`);
    return { url: "data:image/jpeg;base64,AA==", width: 750, height: 1000, tokens: 1000 };
  }),
}));
vi.mock("@/lib/attach/documents", async (original) => ({
  ...(await original<typeof import("@/lib/attach/documents")>()),
  readPdf: vi.fn(async (file: File, _: string, { sees }: { sees: boolean }) => {
    const content = await file.text();
    const pages = Number(/^scan (\d+)/.exec(content)?.[1] ?? 0);
    if (!pages) return { text: `[Page 1]\n${content}`, pages: 1, pictures: [] };
    const pictures = Array.from({ length: sees ? Math.min(pages, 8) : 0 }, (_, i) => ({ url: "data:image/jpeg;base64,AA==", width: 750, height: 1000, tokens: 1000, page: i + 1 }));
    return { text: "", pages, pictures, ...(pages > 8 && sees && { cut: `Only the first 8 of ${pages} pages are included.` }) };
  }),
}));

beforeEach(() => void vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

const lines = (n: number, word = "word") => Array.from({ length: n }, (_, i) => `${word} ${i} of a line that goes on for a while, so that it takes some room.`).join("\n");
const note = (path: string, more: object = {}): Link => ({ kind: "note", path, ...more });
const linkTo = (link: Link, token?: string): Linked => ({ key: keyOf(link), link, ...(token && { token }) });
const drop = (name: string, content: BlobPart = "x", type = ""): Link => ({ kind: "dropped", id: name, file: new File([content], name, { type }) });
const chatOf = (messages: unknown[], more: Partial<StoredChat> = {}): StoredChat =>
  ({ id: "c", title: "Boats", model: "m", vaultLabel: "V", createdAt: 1, updatedAt: 1, messages, ...more }) as StoredChat;
const said = (role: string, text: string) => ({ id: text, role, parts: [{ type: "text", text }] });

interface Setup extends Partial<Omit<ReadFrom, "engine">> {
  excluded?: string[];
}
async function reader(notes: Record<string, string>, { excluded = [], ...more }: Setup = {}) {
  const { engine } = await engineFor(notes, { excluded, embedding: null });
  const from: ReadFrom = {
    engine: engine as unknown as Engine, files: createFakeFiles(), idx: buildNoteIndex("V", Object.keys(notes)),
    getChat: async () => null, getReport: async () => null, sees: true, room: 50_000, ...more,
  };
  const read = (...links: Link[]) => readLinks(links.map((l) => linkTo(l)), from);
  return { engine, from, read, one: async (link: Link) => (await read(link))[0] };
}
const texts = (reads: Read[]) => reads.flatMap((r) => r.attached).map((a) => ("text" in a ? a.text : a.title));
const total = (reads: Read[]) => reads.flatMap((r) => r.attached).reduce((sum, a) => sum + a.tokens, 0);

// ---- notes --------------------------------------------------------------------

test("a note is read whole, page by page, with its token on it", async () => {
  const long = lines(600);
  const { from, engine } = await reader({ "Work/Plan.md": long, "Empty.md": "" });
  const asked = vi.spyOn(engine, "readNote");
  const [read, empty] = await readLinks([linkTo(note("Work/Plan.md"), "[[Plan]]"), linkTo(note("Empty.md"))], from);
  expect(read).toEqual({ key: keyOf(note("Work/Plan.md")), attached: [expect.objectContaining({ kind: "note", title: "Plan", path: "Work/Plan.md", token: "[[Plan]]", text: long, tokens: countTokens(long) })] });
  expect(read.attached[0]).not.toHaveProperty("cut");
  expect(read.attached[0]).not.toHaveProperty("page");
  expect(empty.problem).toBeUndefined();
  expect(asked.mock.calls.filter(([path]) => path === "Work/Plan.md").length).toBeGreaterThan(2);
});

test("one heading, also when a link spells it a little differently", async () => {
  const { read, one } = await reader({ "a.md": "# Plan\n## Costs: 2026 [old]\nten\n## Next\nmore\n# Other\n## Next\nelse" });
  const parts = await read(note("a.md", { heading: "Plan > Next" }), note("a.md", { heading: "Other > Next" }), note("a.md", { heading: "Costs 2026 old" }), note("a.md", { heading: "other" }));
  expect(texts(parts).map((t) => t.trimEnd())).toEqual(["## Next\nmore", "## Next\nelse", "## Costs: 2026 [old]\nten", "# Other\n## Next\nelse"]);
  expect((parts[2].attached[0] as AttachedNote).heading).toContain("Costs: 2026 [old]");
  const gone = await one(note("a.md", { heading: "Nope" }));
  expect(gone).toMatchObject({ attached: [], problem: expect.stringContaining("Nope") });
});

test("one block, with the lines it is on", async () => {
  const { read } = await reader({ "a.md": "Intro\n\n- one\n- two ^b1\n  - below\n- three" });
  const [found, gone] = await read(note("a.md", { block: "b1" }), note("a.md", { block: "zz" }));
  expect(found.attached[0]).toMatchObject({ text: "- two\n  - below", block: "b1", startLine: 4, endLine: 5 });
  expect(gone.problem).toBe('"a.md" has no block "^zz". It may have been changed or removed.');
});

test("selected lines are sent as they were selected", async () => {
  const link: Link = { kind: "lines", path: "a.md", startLine: 2, endLine: 3, text: "as it was" };
  const { one } = await reader({ "a.md": "one\ntwo\nthree" });
  expect((await one(link)).attached[0]).toMatchObject({ kind: "note", path: "a.md", startLine: 2, endLine: 3, text: "as it was" });
});

test("one link that can't be read doesn't stop the others", async () => {
  const { read } = await reader({ "a.md": "fine", "Private/b.md": "secret" }, { excluded: ["private"] });
  const reads = await read(note("Gone.md"), note("Private/b.md"), { kind: "lines", path: "Private/b.md", startLine: 1, endLine: 1, text: "secret" }, { kind: "folder", folder: "Private" }, note("a.md"));
  expect(reads.map((r) => r.attached.length)).toEqual([0, 0, 0, 0, 1]);
  expect(reads[0].problem).toContain("Gone.md");
  for (const r of reads.slice(1, 4)) expect(r.problem).toMatch(/left out/);
  expect(texts(reads)).toEqual(["fine"]);
});

test("being called off rejects", async () => {
  const { from } = await reader({ "a.md": "x" });
  await expect(readLinks([linkTo(note("a.md"))], from, AbortSignal.abort())).rejects.toThrow();
  const stop = new AbortController();
  const slow = readLinks([linkTo({ kind: "chat", id: "c", title: "x" })], { ...from, getChat: async () => (stop.abort(), null) }, stop.signal);
  await expect(slow).rejects.toThrow();
  expect(await readLinks([], from)).toEqual([]);
});

// ---- groups, chats and reports ---------------------------------------------------

test("folders, tags and periods only say how many notes they have", async () => {
  const { read } = await reader({ "Work/a.md": "---\ndate: 2024-05-01\n---\n#plan", "Work/b.md": "---\ndate: 2024-06-01\n---\nx" });
  const reads = await read({ kind: "folder", folder: "Work" }, { kind: "tag", tag: "plan" }, { kind: "dates", label: "May", after: "2024-05-01", before: "2024-05-31" }, { kind: "dates", label: "today", after: "2030-01-01" }, { kind: "tag", tag: "gone" });
  expect(reads.slice(0, 4).flatMap((r) => r.attached)).toMatchObject([
    { kind: "group", title: "Work", filters: { folder: "Work" }, notes: 2 },
    { kind: "group", title: "#plan", filters: { tags: ["plan"] }, notes: 1 },
    { kind: "group", title: "May", filters: { after: "2024-05-01", before: "2024-05-31" }, notes: 1 },
    { kind: "group", title: "today", notes: 0 },
  ]);
  expect(reads[4].problem).toBe("No note has the tag #gone any more.");
});

test("a chat becomes what was asked and answered, and says which notes it is about", async () => {
  const chat = chatOf([
    said("user", "Which boat?"),
    { id: "2", role: "assistant", parts: [{ type: "tool-read_note", state: "output-available", toolCallId: "t", input: {}, output: { path: "Private/x.md", content: "SECRET RESULT", page: 1, pages: 1 } }, { type: "text", text: "The red one (Private/x.md)." }] },
    { id: "3", role: "user", parts: [] }, null,
  ]);
  const { one } = await reader({}, { getChat: async (id) => (id === "c" ? chat : id === "new" ? chatOf([]) : null) });
  const { attached } = await one({ kind: "chat", id: "c", title: "Old name" });
  expect(attached[0]).toMatchObject({ kind: "chat", id: "c", title: "Boats", text: "Question: Which boat?\n\nAnswer: The red one (Private/x.md).", paths: ["Private/x.md"] });
  expect((await one({ kind: "chat", id: "gone", title: "Old" })).problem).toMatch(/"Old" is gone/);
  expect((await one({ kind: "chat", id: "new", title: "New" })).problem).toMatch(/nothing in the chat/);
});

test("a chat or a report about a folder that was left out since says so, and isn't sent", async () => {
  const chat = chatOf([said("user", "Where is it?"), said("assistant", "In private/Diary.md, on line 3.")]);
  const report = { id: "r", title: "Costs", question: "q", markdown: "Ten.", notes: [{ path: "Private/x.md", findings: [{}] }] };
  const links: Link[] = [{ kind: "chat", id: "c", title: "x" }, { kind: "report", id: "r", title: "x" }];
  const about = async (leftOut: string[]) =>
    (await (await reader({}, { leftOut, getChat: async () => chat, getReport: async () => report as any })).read(...links)).map((r) => r.problem);
  expect(await about(["PRIVATE/"])).toEqual(['The chat "Boats" is about notes in a folder you have left out, so it can\'t be sent.', 'The report "Costs" is about notes in a folder you have left out, so it can\'t be sent.']);
  expect(await about([])).toEqual([undefined, undefined]);
  expect(await about(["Priv", ""])).toEqual([undefined, undefined]);
});

test("a long chat keeps what was said last", async () => {
  const messages = Array.from({ length: 60 }, (_, i) => said(i % 2 ? "assistant" : "user", `${i}: ${"words ".repeat(60)}`));
  const { one } = await reader({}, { room: 1000, getChat: async () => chatOf(messages) });
  const [piece] = (await one({ kind: "chat", id: "c", title: "x" })).attached as any[];
  expect(piece.text).toMatch(/^(Question|Answer): \d+:/);
  expect(piece.text).toContain("59: words");
  expect(piece.text).not.toContain(" 0: words");
  expect(piece.tokens).toBeLessThanOrEqual(1000);
  expect(piece.cut).toMatch(/^Only the newest part is sent, about \d+% of it\. The rest doesn't fit\.$/);
});

test("a report brings its question and its text", async () => {
  const report = { id: "r", title: "Costs", question: "What did it cost?", markdown: "## Answer\nTen.\n", notes: [{ path: "a.md", findings: [{}] }, { path: "b.md", findings: [] }] };
  const { one } = await reader({}, { getReport: async (id) => (id === "r" ? report : id === "busy" ? { ...report, markdown: "" } : null) as any });
  expect((await one({ kind: "report", id: "r", title: "x" })).attached).toMatchObject([{ kind: "report", title: "Costs", text: "Question: What did it cost?\n\n## Answer\nTen.", paths: ["a.md"] }]);
  expect((await one({ kind: "report", id: "busy", title: "x" })).problem).toMatch(/isn't finished/);
  expect((await one({ kind: "report", id: "no", title: "Gone one" })).problem).toMatch(/"Gone one" is gone/);
});

// ---- files -----------------------------------------------------------------------

test("files from the vault and from outside are opened as what they are", async () => {
  const { read } = await reader({}, { files: createFakeFiles({ "in/photo.jpg": "x", "in/paper.pdf": "the words", "in/scan.PDF": "scan 3" }) });
  const reads = await read({ kind: "file", path: "in/photo.jpg" }, { kind: "file", path: "in/paper.pdf" }, { kind: "file", path: "in/scan.PDF" }, drop("notes.md", "# Hi\r\nthere"), drop("no-name", "x", "image/png"), { kind: "file", path: "in/gone.png" }, drop("empty.txt", ""));
  expect(reads[0].attached).toMatchObject([{ kind: "picture", title: "photo.jpg", path: "in/photo.jpg", width: 750 }]);
  expect(reads[1].attached).toMatchObject([{ kind: "document", title: "paper.pdf", path: "in/paper.pdf", text: "[Page 1]\nthe words", pages: 1 }]);
  expect(reads[2].attached.map((p) => (p as AttachedPicture).page)).toEqual([1, 2, 3]);
  expect(reads[3].attached).toMatchObject([{ kind: "document", title: "notes.md", text: "# Hi\nthere" }]);
  expect(reads[3].attached[0]).not.toHaveProperty("path");
  expect(reads[4].attached).toMatchObject([{ kind: "picture", title: "no-name" }]);
  expect(reads[5].problem).toContain("in/gone.png");
  expect(reads[6].problem).toContain("empty.txt");
});

test("without eyes, pictures stay and a scanned PDF says it has no text", async () => {
  const { read } = await reader({}, { sees: false, room: 100 });
  const [photo, scan] = await read(drop("a.png"), drop("s.pdf", "scan 2"));
  // a line about the picture is all that is sent, so its size doesn't matter
  expect(photo.attached).toMatchObject([{ kind: "picture" }]);
  expect(scan.problem).toBe('"s.pdf" has no text, only pictures of its pages. Choose a model that can look at pictures to send them.');
});

test("a file is only opened again when it changed, or after it failed", async () => {
  const link = linkTo(drop("a.png"));
  const bad = linkTo(drop("b.png", "bad"));
  const { from } = await reader({});
  await readLinks([link, bad], from);
  const [again] = await readLinks([link, bad], from);
  expect(again.attached).toHaveLength(1);
  expect(vi.mocked(readPicture).mock.calls.map(([, name]) => name)).toEqual(["a.png", "b.png", "b.png"]);
});

test("no more than eight pictures go with a question, and nothing is left out in silence", async () => {
  const { read, one } = await reader({});
  const nine = await read(...Array.from({ length: 9 }, (_, i) => drop(`${i}.png`)));
  expect(nine.map((r) => r.attached.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0]);
  expect(nine[8].problem).toBe('"8.png" is one too many. Only 8 pictures can go with a question.');
  const [, , scan] = await read(drop("a.png"), drop("b.png"), drop("s.pdf", "scan 20"));
  expect(scan.attached).toHaveLength(6);
  expect(scan.attached[0].cut).toBe("Only the first 6 pages of 20 can be sent.");
  expect((await one(drop("s.pdf", "scan 20"))).attached[0].cut).toBe("Only the first 8 of 20 pages are included.");
});

test("what a question being edited kept goes along again", async () => {
  const attached: Attached[] = [1, 2].map((page) => ({ kind: "picture", title: "s.pdf", url: "data:image/jpeg;base64,AA==", width: 1, height: 1, tokens: 10, page }));
  const { one } = await reader({});
  expect((await one({ kind: "kept", id: "k", attached })).attached).toEqual(attached);
});

// ---- making it fit ------------------------------------------------------------------

test("small pieces stay whole, and long ones share the rest", async () => {
  const { read } = await reader({ "small.md": "just this", "a.md": lines(900, "a"), "b.md": lines(900, "b"), "mid.md": lines(100, "m") }, { room: 14_000 });
  const reads = await read(note("a.md"), note("small.md"), note("b.md"), note("mid.md"));
  const [a, small, b, mid] = reads.map((r) => r.attached[0] as AttachedNote);
  expect(small.cut ?? mid.cut).toBeUndefined();
  expect(total(reads)).toBeLessThanOrEqual(14_000);
  for (const piece of [a, b]) {
    // whole pages, so that the model can go on with the next one
    expect(piece).toMatchObject({ page: expect.any(Number), pages: expect.any(Number) });
    expect(piece.page).toBeLessThan(piece.pages!);
    expect(piece.cut).toBe(`Only ${piece.page === 1 ? "page 1" : `pages 1 to ${piece.page}`} of ${piece.pages} ${piece.page === 1 ? "is" : "are"} sent. The model can open the rest.`);
  }
});

test("the page after the last one sent goes on where the text stops", async () => {
  const long = lines(900);
  const { one, engine } = await reader({ "a.md": long }, { room: 8000 });
  const [piece] = (await one(note("a.md"))).attached as AttachedNote[];
  expect(piece.page).toBeGreaterThan(1);
  const { content } = await engine.readNote("a.md", { page: piece.page! + 1 });
  expect(long.startsWith(piece.text + content)).toBe(true);
});

test("a very long note is only read as far as it can be sent", async () => {
  const { one, engine } = await reader({ "a.md": lines(20_000) }, { room: 8000 });
  const asked = vi.spyOn(engine, "readNote");
  expect((await one(note("a.md"))).attached[0].tokens).toBeLessThanOrEqual(8000);
  expect(asked.mock.calls.length).toBeLessThan(6);
});

test("less than a page is cut at the end of a line, and never inside an emoji", async () => {
  const { one } = await reader({ "a.md": lines(400), "emoji.md": "🚀".repeat(3000), "漢.md": "漢字".repeat(3000) }, { room: 500 });
  const [piece] = (await one(note("a.md"))).attached as AttachedNote[];
  expect(piece.text).toMatch(/some room\.$/);
  expect(piece.tokens).toBeGreaterThan(400);
  expect(piece.page).toBeUndefined();
  expect(piece.cut).toMatch(/^Only the first part is sent, about \d+% of it\. The model can open the rest\.$/);
  for (const path of ["emoji.md", "漢.md"]) {
    const [cut] = (await one(note(path))).attached as AttachedNote[];
    expect(cut.tokens).toBeLessThanOrEqual(500);
    expect(cut.text.length).toBeGreaterThan(100);
    expect(cut.text).not.toMatch(/[\uD800-\uDBFF]$/);
  }
});

test("when there is no room for even a part of everything, the last ones say so", async () => {
  const notes = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`n${i}.md`, lines(100)]));
  const { read } = await reader(notes, { room: 1000 });
  const reads = await read(...Object.keys(notes).map((path) => note(path)));
  expect(reads.map((r) => r.attached.length)).toEqual([1, 1, 1, 1, 1, 0]);
  expect(reads[5].problem).toBe('There is no room left for "n5". Remove something, or choose a model that can read more at once.');
  expect(total(reads)).toBeLessThanOrEqual(1000);
  expect((await reader({}, { room: 500 }).then((r) => r.one(drop("a.png")))).problem).toMatch(/no room left for "a\.png"/);
});

// ---- the notes a note links to ---------------------------------------------------------

test("what a note links to comes along, each once, and marked as such", async () => {
  const { from } = await reader(
    { "Home.md": "[[A]] ![[B#Goals]] [[A|again]] [[Nope]] [[C]] ![[p.png]] ![[scan.pdf]] [[Home]]", "x/A.md": "a [[D]]", "B.md": "# Goals\ngoal\n# Rest\nrest", "C.md": "c", "D.md": "d" },
    { files: createFakeFiles({ "in/p.png": "x", "scan.pdf": "scan 2" }) },
  );
  const [home, c] = await readLinks([linkTo(note("Home.md", { more: true }), "[[Home]]"), linkTo(note("C.md"))], from);
  expect(home.attached[0]).toMatchObject({ path: "Home.md", more: true, token: "[[Home]]" });
  expect(home.attached.slice(1).map((a: any) => [a.path, a.heading ?? a.page, a.via])).toEqual([
    ["x/A.md", undefined, "Home.md"], ["B.md", "Goals", "Home.md"], ["in/p.png", undefined, "Home.md"], ["scan.pdf", 1, "Home.md"], ["scan.pdf", 2, "Home.md"],
  ]);
  expect(home.attached.slice(1).every((a) => !a.token)).toBe(true);
  expect(home.behind).toBeUndefined();
  expect(c.attached).toHaveLength(1);
  const [blind] = await readLinks([linkTo(note("Home.md", { more: true }))], { ...from, sees: false });
  expect(blind.attached.every((a) => a.kind === "note")).toBe(true);
});

test("a model that can't look at pictures still gets the text of a PDF in the note, and the rest is said", async () => {
  const files = createFakeFiles({ "p.png": "x", "terms.pdf": "Berths are kept for two nights.", "scan.pdf": "scan 2" });
  const { one } = await reader({ "Home.md": "![[p.png]] ![[terms.pdf]]", "Words.md": "![[terms.pdf]]", "Scan.md": "![[scan.pdf]]" }, { files, sees: false });
  const home = await one(note("Home.md", { more: true }));
  expect(home.attached).toMatchObject([{ kind: "note" }, { kind: "document", path: "terms.pdf", via: "Home.md" }]);
  expect(home.behind).toBe("The pictures in it aren't sent, because this model can't look at pictures.");
  expect((await one(note("Words.md", { more: true }))).behind).toBeUndefined();
  expect((await one(note("Scan.md", { more: true }))).behind).toBe("What it links to can't be read.");
});

test("a note linked from two notes comes along once", async () => {
  const { read } = await reader({ "a.md": "[[c]]", "b.md": "[[c]] [[a]]", "c.md": "c" });
  const reads = await read(note("a.md", { more: true }), note("b.md", { more: true }));
  expect(reads.map((r) => r.attached.map((a: any) => a.path))).toEqual([["a.md", "c.md"], ["b.md"]]);
});

test("at most ten notes and four pictures come along, and it says so", async () => {
  const notes: Record<string, string> = { "Home.md": "" };
  for (let i = 0; i < 25; i++) notes["Home.md"] += `[[n${i}]] `;
  for (let i = 0; i < 25; i++) notes[`n${i}.md`] = `note ${i}`;
  notes["Pics.md"] = Array.from({ length: 6 }, (_, i) => `![[${i}.png]]`).join("\n");
  const { one } = await reader(notes, { files: createFakeFiles(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}.png`, i === 1 ? "bad" : "x"]))) });
  const home = await one(note("Home.md", { more: true }));
  expect(home.attached).toHaveLength(11);
  expect(home.behind).toBe("Only 10 of the 25 notes and files it links to can be sent.");
  expect(home.attached[0].cut).toBeUndefined();
  const pics = await one(note("Pics.md", { more: true }));
  expect(pics.attached).toHaveLength(4);
  expect(pics.behind).toBe("Only 3 of the 6 notes and files it links to can be sent.");
});

test("what comes along only gets the room that is left", async () => {
  const { from } = await reader({ "Home.md": `[[a]] [[b]]\n${lines(90)}`, "a.md": lines(300), "b.md": lines(300) });
  const links = [linkTo(note("Home.md", { more: true }))];
  const whole = countTokens(`[[a]] [[b]]\n${lines(90)}`);
  const [some] = await readLinks(links, { ...from, room: whole + 1000 });
  expect(some.attached[0].cut).toBeUndefined();
  expect(some.attached).toHaveLength(3);
  expect(some.attached.slice(1).every((a) => a.cut)).toBe(true);
  expect(total([some])).toBeLessThanOrEqual(whole + 1000);
  const [none] = await readLinks(links, { ...from, room: whole + 10 });
  expect(none).toMatchObject({ attached: [{ path: "Home.md" }], behind: "There is no room left for what it links to." });
  expect(none.problem).toBeUndefined();
  // before the names of all notes are known
  const [early] = await readLinks(links, { ...from, idx: null });
  expect(early).toMatchObject({ attached: [{ path: "Home.md" }], behind: expect.stringMatching(/still being looked through/) });
});

test("a linked note in a left-out folder never comes along", async () => {
  const { engine, from } = await reader({ "Home.md": "[[Diary]] [[Private/Diary]]", "Private/Diary.md": "secret" });
  await engine.configure({ excluded: ["Private"], embedding: null });
  // the list of names can be older than the choice
  const [home] = await readLinks([linkTo(note("Home.md", { more: true }))], from);
  expect(home.attached).toHaveLength(1);
  expect(JSON.stringify(home)).not.toContain("secret");
  expect(home.behind).toBe("What it links to can't be read.");
});

// ---- while writing -----------------------------------------------------------------------

let root: Root | null = null;
afterEach(async () => {
  await act(() => root?.unmount());
  root = null;
  resetCatalogForTests();
});

const PLAIN = freeModel("maker/plain", "Plain", { pricing: { prompt: "0.000002", completion: "0" } });
const SEES = freeModel("maker/sees", "Sees", { architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } });

async function writing(notes: Record<string, string>) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  stubOpenRouter([PLAIN, SEES], () => new Response());
  await refreshCatalog(true);
  const fake = createFakeWorkspace({ notes: Object.fromEntries(Object.entries(notes).map(([path, text]) => [path, { date: "2024-01-01", text }])) });
  const idx = buildNoteIndex("V", Object.keys(notes));
  let now!: LinkedNow;
  function Probe({ links, model }: { links: Linked[]; model: string }) {
    now = useLinked(links, model);
    return null;
  }
  root = createRoot(document.createElement("div"));
  const show = (links: Linked[], model = PLAIN.id) =>
    act(async () =>
      root!.render(createElement(WorkspaceContext.Provider, { value: fake.workspace as Workspace }, createElement(NoteIndexContext.Provider, { value: idx }, createElement(Probe, { links, model })))),
    );
  const settled = async () => {
    for (let i = 0; now.reading; i++) {
      expect(i, "still reading").toBeLessThan(100);
      await act(() => new Promise((r) => setTimeout(r, 30)));
    }
  };
  const reads = () => fake.engine.named("readNote").length;
  return { fake, show, settled, reads, get now() { return now; } };
}

test("links are read shortly after they stop changing, and typing reads nothing again", async () => {
  const w = await writing({ "a.md": "aaaa", "b.md": "bbbbbbbb" });
  await w.show([]);
  expect(w.now).toMatchObject({ attached: [], tokens: 0, reading: false, blind: false });
  await w.show([linkTo(note("a.md"))]);
  expect(w.now.reading).toBe(true);
  expect(w.reads()).toBe(0);
  await w.settled();
  expect(w.now.attached).toMatchObject([{ path: "a.md", text: "aaaa" }]);
  expect(w.now.tokens).toBe(1);
  expect(w.now.cost).toBeCloseTo(0.000002);
  const before = w.reads();
  await w.show([linkTo(note("a.md"))]);
  expect(w.now.reading).toBe(false);

  // what was read stays on screen while the new one is read
  await w.show([linkTo(note("b.md")), linkTo(note("a.md"))]);
  expect(w.now).toMatchObject({ reading: true, attached: [{ path: "a.md" }] });
  await w.settled();
  expect(w.now.attached.map((a: any) => a.path)).toEqual(["b.md", "a.md"]);
  expect(w.reads()).toBe(before + 2);
  await w.show([]);
  expect(w.now).toMatchObject({ attached: [], tokens: 0, reading: false });
});

test("a model that can't see says so, and one that isn't known has no price", async () => {
  const w = await writing({ "a.md": "aaaa" });
  const photo = linkTo(drop("a.png"));
  await w.show([photo, linkTo(note("a.md"))]);
  await w.settled();
  expect(w.now).toMatchObject({ blind: true, tokens: 1 });
  await w.show([photo, linkTo(note("a.md"))], SEES.id);
  await w.settled();
  expect(w.now).toMatchObject({ blind: false, tokens: 1001, cost: 0 });
  await w.show([linkTo(note("a.md"))], "maker/unknown");
  await w.settled();
  expect(w.now.cost).toBeNull();
});

test("a note that arrives in two ways is sent once", async () => {
  const w = await writing({ "a.md": "[[b]]", "b.md": "b" });
  await w.show([linkTo(note("a.md", { more: true })), linkTo(note("b.md")), linkTo(note("b.md"), "[[b]]")]);
  await w.settled();
  expect(w.now.attached.map((a: any) => [a.path, a.via])).toEqual([["a.md", undefined], ["b.md", undefined]]);
});

test("sending reads everything again, and names the first problem", async () => {
  const notes: Record<string, string> = { "a.md": "old" };
  const w = await writing(notes);
  await w.show([linkTo(note("a.md"))]);
  // at once, also when nothing was read yet
  expect(await act(() => w.now.prepare())).toMatchObject([{ text: "old" }]);
  expect(w.now.attached).toMatchObject([{ text: "old" }]);
  (w.fake.workspace.engine as any).readNote = async (path: string) => {
    if (path === "a.md") return { path, content: "new", page: 1, pages: 1, modifiedAt: "x" };
    throw new Error(`There is no note at "${path}".`);
  };
  expect(await act(() => w.now.prepare())).toMatchObject([{ text: "new" }]);
  await w.show([linkTo(note("a.md")), linkTo(note("gone.md")), linkTo(note("gone too.md"))]);
  await act(() => expect(w.now.prepare()).rejects.toThrow('There is no note at "gone.md".'));
  expect(w.now.read.get(keyOf(note("gone.md")))?.problem).toBe('There is no note at "gone.md".');
});

test("a linked chat whose report is about another vault keeps to the folders left out there", async () => {
  // asked while this vault was open, and its report is from another one
  const messages = [{ id: "q", role: "user", parts: [{ type: "text", text: "Pricing?" }] }, { id: "a", role: "assistant", metadata: { vaultId: "here" }, parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "r1" } }] }];
  const getReport = async () => reportOf({ id: "r1", vaultId: "there" });
  const about = async (leftOutAnywhere: string[]) =>
    (await (await reader({}, { vaultId: "here", leftOut: [], leftOutAnywhere, getChat: async () => chatOf(messages), getReport })).one({ kind: "chat", id: "c", title: "x" })).problem;
  expect(await about(["Work"])).toContain("left out");
  expect(await about(["Private"])).toBeUndefined();
});
