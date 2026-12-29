// @vitest-environment jsdom
/** Paths in an answer: small marks with the whole path under the mouse. */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Markdown } from "@/app/components/chat/Markdown";
import { NoteIndexContext } from "@/app/components/chat/NoteLinks";
import { buildNoteIndex } from "@/app/lib/note-index";
import { numbersIn, numbersOf, sourcesOf } from "@/app/lib/sources";
import { ActionsContext, type Actions } from "@/lib/use-actions";
import { stubBrowser } from "./helpers";
import { $, $$ } from "./ui-app";

const LONG = "Harbour works/Harbour works Diary/Tuesday, May 5, 2015.md";
const idx = buildNoteIndex("V", [LONG, "Ideas/blog.md", "Work/Plan.md"]);
let root: Root;
const openNote = vi.fn();

beforeEach(() => {
  stubBrowser();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  openNote.mockClear();
  document.body.innerHTML = "<div id=root></div>";
  root = createRoot($("#root")!);
});
afterEach(() => act(async () => root.unmount()));

const show = (text: string, isAnswer = true) =>
  act(async () =>
    root.render(
      <ActionsContext.Provider value={{ openNote } as unknown as Actions}>
        <NoteIndexContext.Provider value={idx}>
          <Markdown numbers={isAnswer ? numbersIn(text, idx) : undefined}>{text}</Markdown>
        </NoteIndexContext.Provider>
      </ActionsContext.Provider>,
    ),
  );
const page = () => $(".md")!.textContent!.trim();
const marks = () => $$(".note-mark").map((m) => m.textContent);
const over = (el: Element, type: string) => act(async () => void el.dispatchEvent(new MouseEvent(type, { bubbles: true })));

test("a path after words is a number, the same one each time, and the brackets around it go", async () => {
  await show(`You moved the berth (${LONG}). Later you wrote it down (Ideas/blog.md, ${LONG}:12).`);
  expect(page()).toBe("You moved the berth 1. Later you wrote it down 2, 1.");
  expect(marks()).toEqual(["1", "2", "1"]);
});

test("brackets with words in them stay", async () => {
  await show("You moved it (see Work/Plan.md for the rest).");
  expect(page()).toBe("You moved it (see Plan for the rest).");
});

test("where a line begins with the note, it has its name", async () => {
  await show(`- ${LONG}: the berth\n- **Ideas/blog.md** and Work/Plan.md\n\n| Note | Why |\n| - | - |\n| Work/Plan.md | It is in Ideas/blog.md |`);
  expect($$("li").map((l) => l.textContent)).toEqual(["Tuesday, May 5, 2015: the berth", "blog and Plan"]);
  expect($$("td").map((l) => l.textContent)).toEqual(["Plan", "It is in blog"]);
});

test("a sentence that needs a word gets the name, and one that is complete gets the number", async () => {
  await show(`It was discussed in ${LONG}:5 and in Work/Plan.md. The berth moved Ideas/blog.md, and "Work/Plan.md" says why.`);
  expect(page()).toBe('It was discussed in Tuesday, May 5, 2015 and in Plan. The berth moved 3, and "Plan" says why.');
});

test("a link whose path has a space in it keeps its words, without the brackets", async () => {
  await show(`It starts in spring [the diary](${LONG}), as planned. See [${LONG}](<${LONG}>) and [Work/Plan.md](Work/Plan.md).`);
  expect(page()).toBe("It starts in spring the diary, as planned. See Tuesday, May 5, 2015 and Plan.");
  await act(async () => $(".note-link")!.click());
  expect(openNote.mock.lastCall![0]).toMatchObject({ path: LONG });
});

test("a path in code is a mark as well, and code that says more stays code", async () => {
  await show("It is in `Work/Plan.md`, and `open Work/Plan.md now` opens it.");
  expect(page()).toContain("It is in Plan, and open ");
  expect($$("code")).toHaveLength(1);
});

test("a link that has a name of its own keeps it", async () => {
  await show("As in [[Plan|the plan]], and in [this one](https://example.test).");
  expect(page()).toBe("As in the plan, and in this one.");
});

test("the text of a note shows its paths as they are written", async () => {
  await show("See Work/Plan.md.", false);
  expect(page()).toBe("See Work/Plan.md.");
});

test("the whole path shows under the mouse and for the keyboard, and a press opens the note at its line", async () => {
  await show(`You moved the berth (${LONG}:12).`);
  const mark = $(".note-mark")!;
  expect(mark.getAttribute("aria-label")).toBe(`Tuesday, May 5, 2015, ${LONG}, line 12`);
  expect($(".note-tip")).toBeNull();
  await over(mark, "pointerover");
  expect([...$(".note-tip")!.children].map((c) => c.textContent)).toEqual(["Tuesday, May 5, 2015", "Harbour works/Harbour works Diary", "Line 12"]);
  await over(mark, "pointerout");
  expect($(".note-tip")).toBeNull();
  await act(async () => mark.click());
  await act(async () => void mark.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(openNote.mock.calls.map(([note]) => [note.path, note.startLine])).toEqual([[LONG, 12], [LONG, 12]]);
});

test("the list of sources has the numbers of the answer", () => {
  const read = (path: string) => ({ type: "tool-read_note", toolCallId: path, state: "output-available", input: { path }, output: { path, content: "x", page: 1, pages: 1 } });
  const sources = sourcesOf([read("Work/Plan.md"), { type: "text", text: `First Ideas/blog.md, then ${LONG}, then Ideas/blog.md.` }], idx, []);
  expect(Object.fromEntries(numbersOf(sources))).toEqual({ "Ideas/blog.md": 1, [LONG]: 2 });
  expect(sources.find((s) => s.path === "Work/Plan.md")!.number).toBeUndefined();
});
