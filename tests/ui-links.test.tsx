// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Messages } from "@/app/components/chat/Messages";
import { NoteIndexContext } from "@/app/components/chat/NoteLinks";
import { StartPage } from "@/app/components/chat/StartPage";
import { CommandMenu } from "@/app/components/shell/CommandMenu";
import { NotePreview } from "@/app/components/shell/NotePreview";
import { Sidebar } from "@/app/components/shell/Sidebar";
import { SourcesPanel } from "@/app/components/shell/SourcesPanel";
import { ReportView } from "@/app/components/thorough/ReportView";
import { buildNoteIndex } from "@/app/lib/note-index";
import { sourcesOf } from "@/app/lib/sources";
import type { Report } from "@/lib/analysis/types";
import type { Attached } from "@/lib/attach/types";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import { ActionsContext, type Actions, type NoteTarget } from "@/lib/use-actions";
import type { Library } from "@/lib/use-library";
import { allNotes, VaultContext } from "@/lib/use-vault";
import { WorkspaceContext } from "@/lib/use-workspace";
import { createFakeWorkspace } from "./fake-workspace";
import type { FakeNote } from "./fake-notes";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, control, key, MODELS, openApp, press, resetApp, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */

let root: Root | null = null;
const actions = Object.fromEntries(
  ["newChat", "newAnalysis", "openChat", "openReport", "openNote", "draft", "attach", "edit", "review", "setFilters", "toggleTag", "openSettings", "openAbout"].map((k) => [k, vi.fn()]),
) as unknown as { [K in keyof Actions]: ReturnType<typeof vi.fn> } & Actions;

beforeEach(async () => {
  await resetApp();
  stubOpenRouter(MODELS, () => sse("ok"));
  Object.values(actions).forEach((a) => a.mockReset());
  // jsdom doesn't lay anything out
  Range.prototype.getBoundingClientRect = () => new DOMRect(20, 40, 200, 20);
});
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
});

const note = (text: string): FakeNote => ({ text, date: "2026-12-01" });
const NOTES = {
  "Work/Roadmap.md": note("---\ntags: [plan]\n---\n# Roadmap\n\nLaunch in spring."),
  "Work/Clients/Acme [old] #1.md": note("# Acme"),
  "Home/Café.md": note("# Café"),
};

/** Shows one part of the window, with everything it can ask for recorded in `actions`. */
async function show(ui: React.ReactNode, notes: Record<string, FakeNote> = NOTES) {
  const fake = createFakeWorkspace({ notes });
  const { engine } = fake.workspace;
  await engine.sync();
  const [list, facets] = [await allNotes(engine), await engine.facets()];
  const vault = { label: "Fjord notes", status: null, notes: list, facets, sync: () => {}, takeOver: () => engine.takeOver() };
  const idx = buildNoteIndex("Fjord notes", list.map((n) => n.path));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <WorkspaceContext.Provider value={fake.workspace}>
      <VaultContext.Provider value={vault}>
        <NoteIndexContext.Provider value={idx}>
          <ActionsContext.Provider value={actions}>{ui}</ActionsContext.Provider>
        </NoteIndexContext.Provider>
      </VaultContext.Provider>
    </WorkspaceContext.Provider>,
  );
  return fake;
}

// ---- a question in the chat ---------------------------------------------------

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";
const roadmap: Attached = { kind: "note", title: "Roadmap", path: "Work/Roadmap.md", text: "Launch in spring.", tokens: 1200, token: "[[Roadmap]]" };
const asked = (text: string, pieces: unknown[] = [], metadata: object = {}): UIMessage =>
  ({ id: "q1", role: "user", metadata: { createdAt: "2026-12-01T10:00:00Z", ...metadata }, parts: [...pieces.map((data) => ({ type: "data-attached", data })), { type: "text", text }] }) as UIMessage;
const answer = { id: "a1", role: "assistant", parts: [{ type: "text", text: "In spring." }] } as UIMessage;
const chatWith = (...messages: UIMessage[]) => <Messages messages={messages} events={[]} busy={false} selected={null} onSources={() => {}} onRetry={() => {}} />;
const pieces = () => $$(".pieces > li").map((li) => li.textContent);

test("a question shows what was linked to it, how large it was and what was cut", async () => {
  await show(
    chatWith(
      asked("What now?", [
        roadmap,
        { ...roadmap, heading: "Work > Decisions", startLine: 4, endLine: 9, tokens: 80, cut: "The first 2 of 5 pages." },
        { ...roadmap, startLine: 6, endLine: 6, tokens: 12 },
        { kind: "group", title: "Work/Clients", tokens: 5, filters: { folder: "Work/Clients" }, notes: 42 },
        { kind: "group", title: "last week", tokens: 5, filters: { after: "2026-11-23" }, notes: 1 },
        { kind: "chat", title: "Berth prices", id: "c1", text: "…", tokens: 300 },
        { kind: "document", title: "offer.pdf", text: "…", tokens: 50 },
        { ...roadmap, title: "Diary", via: "Work/Roadmap.md" },
        { ...roadmap, title: "Goals", via: "Work/Roadmap.md" },
      ], { only: true, format: "table" }),
    ),
  );
  await until(() => $(".pieces"));
  expect(pieces()).toEqual([
    "Roadmap1.2k tokens", "Roadmap, Decisions80 tokensonly part of it", "Roadmap, line 612 tokens", "Work/Clients42 notes", "last week1 note",
    "Berth prices300 tokens", "offer.pdf50 tokens", "and 2 linked notes", "Only what was linked", "Format: table",
  ]);
  control(/^Roadmap, Decisions/)!.click();
  expect(actions.openNote).toHaveBeenLastCalledWith({ path: "Work/Roadmap.md", heading: "Work > Decisions", startLine: 4, endLine: 9 });
  await press("and 2 linked notes");
  await until(() => pieces().some((p) => p?.startsWith("Goals")));
});

test("a picture is small until it is opened, and Escape gives the focus back", async () => {
  await show(chatWith(asked("What is this?", [{ kind: "picture", title: "berth.jpg", url: PIXEL, width: 1568, height: 900, tokens: 1800 }])));
  const small = await until(() => control("Open berth.jpg"));
  expect(small.querySelector("img")!.getAttribute("src")).toBe(PIXEL);
  small.focus();
  small.click();
  const dialog = await until(() => $("[role=dialog]"));
  expect(dialog.querySelector("img")!.getAttribute("alt")).toBe("berth.jpg");
  expect(dialog.textContent).toContain("1,568 by 900 pixels");
  key("Escape");
  await until(() => !$("[role=dialog]"));
  expect(document.activeElement).toBe(small);
});

test("a scanned PDF shows its pages, and that there were more", async () => {
  const page = { kind: "picture", title: "scan.pdf", url: PIXEL, width: 900, height: 1200, tokens: 1500 };
  await show(chatWith(asked("What does it say?", [{ ...page, page: 1, cut: "Only the first 2 pages of 9 can be sent." }, { ...page, page: 2 }])));
  await until(() => control("Open scan.pdf, page 2"));
  expect(pieces()).toEqual(["only part of it", ""]);
  await press("Open scan.pdf, page 1");
  expect((await until(() => $("[role=dialog]"))).textContent).toContain("Only the first 2 pages of 9 can be sent.");
});

test("damaged pieces are counted, and nothing outside askvault is ever loaded", async () => {
  const picture = { kind: "picture", title: "x", width: 1, height: 1, tokens: 1 };
  await show(
    chatWith(
      asked("Hi", [
        null, 7, { kind: "note" }, { kind: "from the future", title: "?" }, { ...roadmap, tokens: "many" },
        ...["https://attacker.example/p.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:text/html;base64,PGI+", "javascript:alert(1)"].map((url) => ({ ...picture, url })),
        roadmap,
      ], { format: "poem", only: "yes" }),
      answer,
    ),
  );
  await until(() => $(".pieces"));
  expect(pieces()).toEqual(["Roadmap1.2k tokens", "9 pieces can’t be shown"]);
  expect($$("img")).toEqual([]);
  expect($(".bubble-user")!.textContent).toBe("Hi");
});

test("a note named in the question becomes a link, and everything else stays the text that was typed", async () => {
  const token = "[[Work/Clients/Acme [old] #1]]";
  const text = `Is **[[Roadmap#Decisions]]** ready for ${token} and [[Nobody]]? <img src=x onerror=alert(1)> [a](https://x.example) Home/Café.md`;
  await show(chatWith(asked(text, [{ ...roadmap, title: "Acme", path: "Work/Clients/Acme [old] #1.md", token }])));
  const bubble = await until(() => $(".bubble-user"));
  expect(bubble.textContent).toBe(text);
  expect(bubble.querySelector("img, strong, a[href]")).toBeNull();
  const links = [...bubble.querySelectorAll<HTMLElement>(".note-link")];
  expect(links.map((l) => l.textContent)).toEqual(["[[Roadmap#Decisions]]", token]);
  links[0].click();
  expect(actions.openNote.mock.lastCall![0]).toMatchObject({ path: "Work/Roadmap.md", heading: "Decisions" });
  links[1].click();
  expect(actions.openNote.mock.lastCall![0]).toMatchObject({ path: "Work/Clients/Acme [old] #1.md" });
});

test("a note that is gone or left out since can't be opened from an old question", async () => {
  await show(chatWith(asked("About [[Secret]]", [{ ...roadmap, title: "Secret", path: "Private/Secret.md", token: "[[Secret]]" }])));
  await until(() => $(".pieces"));
  expect($(".pieces button")).toBeNull();
  expect($(".bubble-user .note-link")).toBeNull();
});

test("a linked chat opens, and one that was deleted says so", async () => {
  await putChat({ id: "c1", title: "Berth prices", model: "m", vaultLabel: "v", createdAt: 1, updatedAt: 1, messages: [] });
  const record = { kind: "chat", text: "…", tokens: 300 };
  await show(chatWith(asked("And?", [{ ...record, id: "c1", title: "Berth prices" }, { ...record, id: "gone", title: "Old one" }, { ...record, kind: "report", id: "r9", title: "Old report" }])));
  await press(/^Berth prices/);
  await until(() => actions.openChat.mock.calls.length);
  expect(actions.openChat).toHaveBeenCalledWith("c1");
  await press(/^Old one/);
  await until(() => $$(".pieces > li")[1].textContent?.includes("deleted"));
  await press(/^Old report/);
  await until(() => $$(".pieces > li")[2].textContent?.includes("deleted"));
  expect(actions.openReport).not.toHaveBeenCalled();
});

test("Edit puts the question back with its settings, but not while an answer is being written", async () => {
  const question = asked("What is in [[Roadmap]]?", [roadmap], { only: true, format: "short", filters: { folder: "Work" } });
  await show(chatWith(question, answer));
  await press("Edit");
  expect(actions.edit).toHaveBeenCalledWith(
    expect.objectContaining({ id: "q1", text: "What is in [[Roadmap]]?", only: true, format: "short", filters: { folder: "Work" }, links: expect.any(Array) }),
  );
  root!.unmount();
  await show(<Messages messages={[question]} events={[]} busy selected={null} onSources={() => {}} onRetry={() => {}} />);
  await until(() => $(".question-actions"));
  expect($<HTMLButtonElement>(".question-actions button")!.disabled).toBe(true);
  expect(control("Edit")).toBeUndefined();
});

test("a question can be kept as a prompt, under a name of its own", async () => {
  await show(chatWith(asked("What is still open or undecided in the projects from this autumn?")));
  await press("Save as prompt");
  const name = await until(() => $<HTMLInputElement>("input[aria-label='Name for this prompt']"));
  expect(document.activeElement).toBe(name);
  expect(name.value).toBe("What is still open or undecided in the");
  key("Escape");
  await until(() => !$(".question-save"));
  expect(document.activeElement).toBe(await until(() => control("Save as prompt")));

  await press("Save as prompt");
  const field = await until(() => $<HTMLInputElement>("input[aria-label='Name for this prompt']"));
  type(field, "  ");
  await until(() => $<HTMLButtonElement>(".question-save .primary-sm")!.disabled);
  type(field, "Loose ends");
  await press("Save");
  await until(() => !$(".question-save"));
  expect(localStorage.getItem("askvault.prompts.v1")).toContain("Loose ends");
});

test("going through all notes takes the question's links along", async () => {
  await show(chatWith(asked("What is in [[Roadmap]]?", [roadmap], { filters: { folder: "Work" } }), answer));
  await press("Go through all notes");
  const [text, opts] = actions.draft.mock.lastCall!;
  expect(text).toBe("What is in [[Roadmap]]?");
  expect(opts).toMatchObject({ mode: "thorough", filters: { folder: "Work" }, links: expect.any(Array) });
});

// ---- sources ------------------------------------------------------------------

test("what was linked comes first in the sources, and no note is listed twice", async () => {
  const hit = { path: "Work/Roadmap.md", heading: "Plan", startLine: 10, endLine: 12, text: "Later", via: ["keyword"] };
  const parts = [
    { type: "tool-search_notes", state: "output-available", input: {}, output: [{ ...hit, path: "Home/Café.md" }, hit] },
    { type: "text", text: "See Home/Café.md and Work/Roadmap.md" },
  ];
  const linked = [
    { ...roadmap, heading: "Work > Budget" }, { ...roadmap, startLine: 4, endLine: 6, cut: "The first 2 of 5 pages." }, { ...roadmap, startLine: 20, endLine: 21 }, null,
    { kind: "group", title: "#health", tokens: 3, filters: { tags: ["health"] }, notes: 7 },
  ] as Attached[];
  const sources = sourcesOf(parts, buildNoteIndex("v", Object.keys(NOTES)), linked);
  expect(sources.map((s) => [s.path, s.linked?.length ?? 0])).toEqual([["Work/Roadmap.md", 3], ["group 4", 1], ["Home/Café.md", 0]]);
  expect(sources[0].sections.map((s) => s.startLine)).toEqual([4, 20, 10]);
  expect(sourcesOf(parts, null)).toHaveLength(2); // as before, without a question

  await show(<SourcesPanel sources={sources} busy={false} />);
  const groups = await until(() => ($$(".sources section").length ? $$(".sources section") : null));
  expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Linked by you", "Named in the answer"]);
  expect(groups[0].textContent).toContain("Roadmap, Budget");
  expect(groups[0].textContent).toContain("The first 2 of 5 pages.");
  expect(groups[0].textContent).toContain("#health7 notes");
});

// ---- the note panel -----------------------------------------------------------

// every word is on one line only, so where it is on screen can be compared with the file
const EVERYTHING = `---
title: alpha
---
# bravo

charlie delta **echo**
foxtrot *golf
hotel* india [juliet
kilo](https://x.example)
lima ![mike](a.png) november  
oscar

- papa
- quebec
  romeo
  - sierra **tango**

    uniform victor
- [ ] whiskey

> xray
> yankee \`zulu\`

\`\`\`js
one
  two

three
\`\`\`

    four
    five

| six | seven |
|---|---|
| eight | nine [[Roadmap|ten]] |

eleven
===

<div>
twelve
</div>

1. thirteen
   ~~~
   fourteen
   ~~~
2. fifteen Work/Roadmap.md
   sixteen

\`\`\`
seventeen
eighteen`;

async function preview(text: string, style: "reading" | "source", target: Partial<NoteTarget> = {}) {
  await show(<NotePreview target={{ path: "Log.md", ...target }} style={style} onStyle={() => {}} />, { ...NOTES, "Log.md": note(text) });
  await until(() => $(".note-text, .source-lines"));
}

/** Selects from the first word to the end of the second, as a person would with a mouse. */
function select(from: string, to = from) {
  const find = (word: string) => {
    const texts = document.createTreeWalker($(".preview-body")!, NodeFilter.SHOW_TEXT);
    for (let n = texts.nextNode(); n; n = texts.nextNode()) if (n.nodeValue!.includes(word)) return n as Text;
    throw new Error(`"${word}" isn't on screen`);
  };
  const range = document.createRange();
  range.setStart(find(from), find(from).nodeValue!.indexOf(from));
  range.setEnd(find(to), find(to).nodeValue!.indexOf(to) + to.length);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}
async function pick(from: string, to?: string) {
  actions.attach.mockReset();
  select(from, to);
  (await until(() => $(".add-selection"))).click();
  const link = actions.attach.mock.lastCall![0];
  document.dispatchEvent(new Event("selectionchange"));
  await until(() => !$(".add-selection"));
  return link;
}

test.each(["reading", "source"] as const)("every word in %s view knows its own line in the file", async (style) => {
  await preview(EVERYTHING, style, { startLine: 6, endLine: 8 }); // with lines marked, as after opening a source
  const lines = EVERYTHING.split("\n");
  const lineOf = (word: string) => lines.flatMap((l, i) => (new RegExp(`\\b${word}\\b`).test(l) ? [String(i + 1)] : []));
  const words = [...new Set(EVERYTHING.match(/[a-z]{3,}/g))].filter((w) => lineOf(w).length === 1 && !["https", "example"].includes(w));
  const seen: string[] = [];
  const texts = document.createTreeWalker($(".note-text, .source-lines")!, NodeFilter.SHOW_TEXT);
  for (let n = texts.nextNode(); n; n = texts.nextNode())
    for (const word of words) {
      if (!new RegExp(`\\b${word}\\b`).test(n.nodeValue!)) continue;
      const at = n.parentElement!.closest<HTMLElement>("[data-line]");
      expect([word, at?.dataset.line, at?.dataset.end]).toEqual([word, ...lineOf(word), ...lineOf(word)]);
      seen.push(word);
    }
  for (const w of ["bravo", "golf", "hotel", "juliet", "kilo", "oscar", "romeo", "tango", "victor", "whiskey", "yankee", "one", "three", "four", "five", "seven", "nine", "eleven", "twelve", "fourteen", "sixteen", "eighteen"])
    expect(seen).toContain(w);
  expect($$(".hl, .hl-line").map((e) => e.textContent).join(" ")).toMatch(style === "source" ? /charlie.*foxtrot.*hotel/s : /charlie/);
});

test("selected words are sent exactly, and formatted ones as the lines they are on", async () => {
  await preview(EVERYTHING, "reading");
  expect(await pick("delta")).toEqual({ kind: "lines", path: "Log.md", startLine: 6, endLine: 6, text: "delta" });
  // across a paragraph break and formatting: the note's own lines
  expect(await pick("november", "quebec")).toMatchObject({ startLine: 10, endLine: 14, text: "lima ![mike](a.png) november  \noscar\n\n- papa\n- quebec" });
  expect(await pick("six", "eight")).toMatchObject({ startLine: 34, endLine: 36, text: "| six | seven |\n|---|---|\n| eight | nine [[Roadmap|ten]] |" });
  // code keeps its spaces and empty lines
  expect(await pick("two", "three")).toMatchObject({ startLine: 26, endLine: 28, text: "two\n\nthree" });
  expect(await pick("Image", ": mike")).toMatchObject({ startLine: 10, endLine: 10, text: "lima ![mike](a.png) november  " });
  expect(await pick("fifteen", "sixteen")).toMatchObject({ startLine: 49, endLine: 50 });
});

test("source view sends the exact selection, over several lines too", async () => {
  await preview(EVERYTHING, "source");
  expect(await pick("title", "bravo")).toEqual({ kind: "lines", path: "Log.md", startLine: 2, endLine: 4, text: "title: alpha\n---\n# bravo" });
  expect(await pick("golf", "oscar")).toMatchObject({ startLine: 7, endLine: 11, text: "golf\nhotel* india [juliet\nkilo](https://x.example)\nlima ![mike](a.png) november  \noscar" });
});

test("a selection that runs past the note takes only the note's own text", async () => {
  await preview("First line.\n\nLast line.", "reading");
  const range = document.createRange();
  range.selectNodeContents(document.body);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  await press("Ask about lines 1 to 3"); // in the bar, for the keyboard
  expect(actions.attach).toHaveBeenCalledWith({ kind: "lines", path: "Log.md", startLine: 1, endLine: 3, text: "First line.\n\nLast line." });

  // a triple click ends at the start of the next paragraph
  const [first, last] = $$(".note-text p");
  range.setStart(first.firstChild!, 0);
  range.setEnd(last, 0);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  await until(() => control("Ask about line 1"));
});

test("a selection elsewhere in the window offers nothing", async () => {
  await preview("Only this.", "reading");
  const range = document.createRange();
  range.selectNodeContents($(".preview-head h3")!);
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  await new Promise((r) => setTimeout(r, 260));
  expect($(".add-selection")).toBeNull();
});

test("a note, or one section of it, is linked to the question", async () => {
  await preview("# Log\n\n## Harbour\n\n### Decisions\n\na\n\n## Kitchen\n\n### Decisions\n\nb\n\n```\n# not a heading\n```", "reading");
  await press("Ask about this note");
  expect(actions.attach).toHaveBeenLastCalledWith({ kind: "note", path: "Log.md" });
  await press("Ask about a section");
  const list = await until(() => $(".section-picker"));
  expect([...list.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Log", "Harbour", "Decisions", "Kitchen", "Decisions"]);
  list.querySelectorAll("button")[4].click();
  expect(actions.attach).toHaveBeenLastCalledWith({ kind: "note", path: "Log.md", heading: "Log > Kitchen > Decisions" });
  await until(() => !$(".section-picker"));
  await press("Ask about a section");
  await press("Harbour", await until(() => $(".section-picker")));
  expect(actions.attach).toHaveBeenLastCalledWith({ kind: "note", path: "Log.md", heading: "Harbour" });
});

test.each([
  ["Log > Kitchen > Decisions", 7],
  ["Kitchen#Decisions", 3],
  ["Kitchen", 5],
  ["^pick", 9],
])("a link to %s opens at its line", async (heading, line) => {
  await preview("# Log\n## Harbour\n### Decisions\n\n## Kitchen\n\n### Decisions\n\n- oak ^pick", "reading", { heading });
  await until(() => $(".preview-where")?.textContent === `Line ${line}`);
});

// ---- the sidebar, the command menu and reports ----------------------------------

const chat = (id: string, title: string): StoredChat => ({ id, title, model: "m", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: Date.now(), messages: [] });
const report = (over: object = {}) =>
  ({
    id: "r1", title: "Berths", question: "Berths?", scope: { kind: "relevant" }, model: "m", vaultId: "fake", vaultLabel: "Fjord notes", state: "done", notes: [],
    droppedQuotes: 0, markdown: "Text", estimatedCost: 0, cost: 0, createdAt: 1, updatedAt: 1, ...over,
  }) as Report;
const library = { chats: [chat("front", "In front"), chat("old", "An old one")], reports: [report(), report({ id: "r2", title: "Not written yet", markdown: "" })] } as unknown as Library;
const sidebar = (props: object = {}) => <Sidebar library={library} activeChat="front" activeReport={null} busy={new Set()} filters={{}} {...props} />;

test("notes and folders in the sidebar can be added to the question", async () => {
  await show(sidebar());
  await press(/^Notes/);
  await press("Add Roadmap to your question");
  expect(actions.attach).toHaveBeenLastCalledWith({ kind: "note", path: "Work/Roadmap.md" });
  expect(actions.openNote).not.toHaveBeenCalled();
  await press("Ask about the folder Work");
  expect(actions.attach).toHaveBeenLastCalledWith({ kind: "folder", folder: "Work" });
  expect(actions.setFilters).not.toHaveBeenCalled();
});

test("a note can be dragged onto the message box as text", async () => {
  await show(sidebar());
  await press(/^Notes/);
  const row = await until(() => $(".note-row[title='Work/Roadmap.md']"));
  const setData = vi.fn();
  row.dispatchEvent(Object.assign(new Event("dragstart", { bubbles: true }), { dataTransfer: { setData } }));
  expect(setData).toHaveBeenCalledWith("text/plain", expect.stringContaining("Roadmap"));
});

test("chats and finished reports can be used in a question, but not a chat in itself", async () => {
  await show(sidebar({ activeChat: null, frontChat: "front" })); // a report is shown, and the chat waits behind it
  await press("Use An old one in a question");
  expect(actions.attach).toHaveBeenLastCalledWith({ kind: "chat", id: "old", title: "An old one" });
  expect(control("Use In front in a question")).toBeUndefined();
  await press(/^Reports/);
  await press("Use Berths in a question");
  expect(actions.attach).toHaveBeenLastCalledWith({ kind: "report", id: "r1", title: "Berths" });
  expect(control("Use Not written yet in a question")).toBeUndefined();
});

test("Alt and Enter in the command menu adds the note instead of opening it", async () => {
  const close = vi.fn();
  await show(<CommandMenu library={library} commands={[]} onClose={close} />);
  const input = await until(() => $<HTMLInputElement>(".command input"));
  type(input, "roadmap");
  await until(() => $("[role=option][aria-selected=true]")?.textContent?.startsWith("Roadmap"));
  key("Enter", { altKey: true });
  expect(close).toHaveBeenCalledOnce();
  expect(actions.attach).toHaveBeenCalledWith({ kind: "note", path: "Work/Roadmap.md" });
  expect(actions.openNote).not.toHaveBeenCalled();
  expect($(".command-foot")!.textContent).toContain("to add a note to your question");

  $(".command-add")!.click(); // with a mouse or a finger
  expect(actions.attach).toHaveBeenCalledTimes(2);
  key("Enter");
  expect(actions.openNote).toHaveBeenCalledWith({ path: "Work/Roadmap.md" });
});

test("a report can be asked about once it is written", async () => {
  await show(<ReportView report={report()} library={library} />);
  await press("Ask about this report");
  expect(actions.attach).toHaveBeenCalledWith({ kind: "report", id: "r1", title: "Berths" });
  root!.unmount();
  document.body.innerHTML = "";
  await show(<ReportView report={report({ markdown: "", state: "paused" })} library={library} />);
  await until(() => $(".report-actions"));
  expect(control("Ask about this report")).toBeUndefined();
});

test("the start page tells which signs link things, unless there is nothing to link", async () => {
  const start = <StartPage mode="ask" chats={[]} reports={[]} onAsk={() => {}} />;
  await show(start);
  expect((await until(() => $(".start-tip"))).textContent).toContain("type [[ for a note");
  root!.unmount();
  document.body.innerHTML = "";
  await show(start, {});
  await until(() => $(".empty"));
  expect($(".start-tip")).toBeNull();
});

// ---- in the whole window --------------------------------------------------------

test("on a narrow window, asking about a note closes the panel and goes to the message box", async () => {
  await openApp();
  // from here on the window is narrow, where both panels are drawers
  const narrow = { matches: false, addEventListener() {}, removeEventListener() {} };
  window.matchMedia = (() => narrow) as any;
  key("k", { metaKey: true }, window);
  type(await until(() => $<HTMLInputElement>(".command input")), "rye bread");
  await until(() => $("[role=option][aria-selected=true]")?.textContent?.startsWith("Rye bread"));
  key("Enter");
  await press("Ask about this note", await until(() => $(".drawer .preview")));
  await until(() => !$(".drawer"));
  await until(() => document.activeElement === $(".composer textarea"));
  await act(async () => {});
  expect(await listChats()).toEqual([]); // nothing was sent
});
