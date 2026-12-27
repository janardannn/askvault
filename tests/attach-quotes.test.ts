import type { UIMessage } from "ai";
import { expect, test } from "vitest";
import { quotesNotFound } from "@/app/lib/quote-check";
import { ATTACHED, type Attached } from "@/lib/attach/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
const HARBOUR = "Projects/Harbour app/Harbour app.md";
const TEXT = "## Decisions\n\nWe picked SQLite on the device and sync later. A server first would have cost us the whole autumn.";
const note: Attached = { kind: "note", title: "Harbour app", tokens: 30, path: HARBOUR, heading: "Decisions", startLine: 8, endLine: 10, text: TEXT, modifiedAt: "2026-12-01" };

let ids = 0;
const asked = (text: string, ...attached: Attached[]) =>
  ({ id: `m${++ids}`, role: "user", parts: [{ type: "text", text }, ...attached.map((data) => ({ type: ATTACHED, data }))] }) as unknown as UIMessage;
const answered = (text: string, ...parts: any[]) => ({ id: `m${++ids}`, role: "assistant", parts: [...parts, { type: "text", text }] }) as unknown as UIMessage;
const check = (...messages: UIMessage[]) => quotesNotFound(messages, messages.length - 1);
const says = (quote: string, source = HARBOUR) => `You wrote: "${quote}" (${source})`;

const RIGHT = "We picked SQLite on the device and sync later";
const WRONG = "We never wanted a database on the device";

test("what was linked counts as read, and a quote that isn't in it is still found out", () => {
  expect(check(asked("What did I decide?", note), answered(says(RIGHT)))).toEqual([]);
  expect(check(asked("What did I decide?", note), answered(says(WRONG)))).toEqual([WRONG]);
  // also in a later answer
  const before = [asked("What did I decide?", note), answered("SQLite.")];
  expect(check(...before, asked("Where?"), answered(says(RIGHT)))).toEqual([]);
  expect(check(...before, asked("Where?"), answered(says(WRONG)))).toEqual([WRONG]);
});

test("names of what was linked aren't taken for quotes", () => {
  const group: Attached = { kind: "group", title: "Work/Clients", token: "@Work/Clients", tokens: 5, filters: { folder: "Work/Clients in the north of town" }, notes: 4 };
  expect(check(asked("q", note, group), answered(`Your note says it in "Harbour app", and "Work/Clients in the north of town" has more.`))).toEqual([]);
});

test("reports, chats and files count too", () => {
  for (const piece of [{ kind: "report", id: "r" }, { kind: "chat", id: "c" }, { kind: "document", path: "Files/plan.pdf" }, { kind: "document" }] as object[]) {
    const linked = { title: "Old plan", tokens: 30, text: TEXT, ...piece } as Attached;
    expect(check(asked("What did I decide?", linked), answered(says(RIGHT)))).toEqual([]);
    expect(check(asked("What did I decide?", linked), answered(says(WRONG)))).toEqual([WRONG]);
  }
});

test("a sentence in a PDF can go on over the end of a page", () => {
  const pdf: Attached = { kind: "document", title: "plan.pdf", tokens: 30, pages: 2, text: "[Page 1]\nWe picked SQLite on the\n\n[Page 2]\ndevice and sync later." };
  expect(check(asked("q", pdf), answered(says(RIGHT, "plan.pdf")))).toEqual([]);
});

test("pages that were linked and pages that were read afterwards belong together", () => {
  const cut = TEXT.indexOf("on the device");
  const first: Attached = { ...note, startLine: undefined, endLine: undefined, text: TEXT.slice(0, cut), page: 1, pages: 2, cut: "Only the first page." } as Attached;
  const second = { type: "tool-read_note", toolCallId: "t", state: "output-available", input: { path: HARBOUR, heading: "Decisions", page: 2 }, output: { path: HARBOUR, content: TEXT.slice(cut), page: 2, pages: 2, modifiedAt: "2026-12-01" } };
  expect(check(asked("q", first), answered(says(RIGHT), second))).toEqual([]);
  // a quote without a source is only doubted once everything has been read
  const doubtful = `The clearest line is "${WRONG}".`;
  expect(check(asked("q", first), answered(doubtful))).toEqual([]);
  expect(check(asked("q", first), answered(doubtful, second))).toHaveLength(1);
  expect(check(asked("q", { ...note, cut: "Too long." }), answered(doubtful))).toEqual([]);
  expect(check(asked("q", note), answered(doubtful))).toHaveLength(1);
});

test("with a picture anywhere in the chat, nothing is reported, since it can hold any words", () => {
  const photo: Attached = { kind: "picture", title: "board.jpg", tokens: 900, url: "data:image/jpeg;base64,AAAA", width: 800, height: 800 };
  expect(check(asked("q", note, photo), answered(says(WRONG)))).toEqual([]);
  expect(check(asked("q", photo), answered("A board."), asked("And my note?", note), answered(says(WRONG)))).toEqual([]);
});
