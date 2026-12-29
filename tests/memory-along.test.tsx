// @vitest-environment jsdom
/** Learning while an answer is written: from the notes that were opened for it, and from no others. */

import "fake-indexeddb/auto";
import { act } from "react";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildNoteIndex } from "@/app/lib/note-index";
import type { Report } from "@/lib/analysis/types";
import { refreshCatalog, resetCatalogForTests } from "@/lib/catalog";
import { dropKept, keepOpen } from "@/lib/lock-store";
import { makeLock } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import { Along, MOST_FREE, openedFor, openedForReport } from "@/lib/memory/along";
import { markOf, materialIn, nextToLearn } from "@/lib/memory/from-chat";
import { EMPTY } from "@/lib/memory/graph";
import { Memory } from "@/lib/memory/memory";
import { BATCH } from "@/lib/memory/teach";
import { teacherModel, teacherName, whatItReads } from "@/lib/memory/teacher";
import { getSettings, leaveOut, learnFromOpened, learnWith, saveSettings } from "@/lib/settings";
import { FakeRemote } from "./fake-remote";
import { allSaved, serverInUse } from "./fake-server";
import { stubBrowser, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, MODELS, openApp, press, resetApp, toolCall, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const PAID = "maker/steady";
const FREE = "nvidia/super:free";
const says = (text: string) =>
  new Response(`data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 9, completion_tokens: 9, total_tokens: 18, cost: 0.0002 } })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
const adds = (title: string) => says(JSON.stringify({ steps: [{ do: "add", id: "a", kind: "theme", title, sure: "said" }] }));
const words = (body: any) => JSON.stringify(body.messages);
const isLearning = (body: any) => /<said by=|<note name=/.test(words(body));

const NOTES = {
  "Journal/Berth.md": { text: "# Berth\n\nI moved the sloop to Oslo.", date: "2026-01-02" },
  "Journal/Long.md": { text: `# Long\n\n${"I sail every summer. ".repeat(1_000)}`, date: "2026-01-03" },
  "Clippings/Tax.md": { text: "# Tax\n\nAn article about something else.", date: "2026-01-04" },
};
let bodies: any[];
let answer: (body: any) => Response | Promise<Response>;
let learns: (body: any) => Response | Promise<Response>;
let remote: FakeRemote;
let key: CryptoKey;
const learned = () => bodies.filter(isLearning);
const fromNotes = () => learned().map(words).filter((w) => w.includes("<note name="));
const fromChat = () => learned().map(words).filter((w) => w.includes("<said by="));
const pause = (ms = 300) => new Promise<void>((r) => setTimeout(r, ms));
const known = async () => Object.values((await Memory.open(remote, key)).graph.nodes).map((n) => n.title);
const answered = () => until(() => $$(".view:not([hidden]) .msg-foot").length === 1);
/** The answer reads these notes, one after the other. */
const reads = (paths: string[], end: () => Response | Promise<Response> = () => says("You moved it.")) => (body: any) => {
  const n = body.messages.filter((m: any) => m.role === "tool").length;
  return n < paths.length ? toolCall("read_note", { path: paths[n] }) : end();
};

beforeEach(async () => {
  await resetApp();
  remote = new FakeRemote();
  const made = await makeLock("a fine passphrase", 100_000);
  key = made.key;
  await new LockedItems(remote, "lock").save("key", JSON.stringify(made.saved));
  await keepOpen(key, "ada", made.saved.salt, 60);
  saveSettings({ memory: { use: true, learn: true, since: 0, model: PAID } });
  answer = () => says("Fine.");
  learns = () => says(JSON.stringify({ steps: [] }));
  bodies = stubOpenRouter(MODELS, (body) => (isLearning(body) ? learns(body) : answer(body)));
});
afterEach(async () => {
  await closeApp();
  await dropKept();
  stubBrowser();
  vi.unstubAllGlobals();
});

test("the notes an answer opens are learned from, with what was asked, and no other note is", async () => {
  answer = reads(["Journal/Berth.md"]);
  learns = (body) => (words(body).includes("<note name=") ? adds("Sails from Oslo") : says(JSON.stringify({ steps: [] })));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("Where is my sloop?");
  await until(() => fromNotes().length === 1 && fromChat().length === 1); // and nobody waited for a quiet minute
  expect(fromNotes()[0]).toContain("I moved the sloop to Oslo.");
  expect(fromNotes()[0]).toContain("<asked>\\nWhere is my sloop?");
  expect(learned().map(words).join()).not.toContain("something else");
  expect(learned().every((b) => b.model === PAID)).toBe(true);
  await until(() => remote);
  await vi.waitFor(async () => expect(await known()).toEqual(["Sails from Oslo"]));
  const { from } = Object.values((await Memory.open(remote, key)).graph.nodes)[0];
  expect(from).toMatchObject([{ kind: "note", id: "Journal/Berth.md" }]);
});

test("a long note is learned from while the answer is still being written, and not again when it is there", async () => {
  let finish = () => {};
  const wait = new Promise<void>((r) => (finish = r));
  answer = reads(["Journal/Long.md"], async () => (await wait, says("Every summer.")));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("When do I sail?");
  await until(() => fromNotes().length === 1);
  expect($(".view:not([hidden]) .msg-foot")).toBeNull();
  expect(fromChat()).toEqual([]); // there is no answer yet
  finish();
  await answered();
  await until(() => fromChat().length === 1);
  await pause();
  expect(fromNotes()).toHaveLength(1);
});

test("with the switch off, only the question and the answer are learned from", async () => {
  learnFromOpened(false);
  answer = reads(["Journal/Berth.md"]);
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("Where is my sloop?");
  await until(() => fromChat().length === 1);
  await pause();
  expect(fromNotes()).toEqual([]);
});

test("nothing is learned from the notes of a chat the memory is kept out of", async () => {
  answer = reads(["Journal/Long.md"]);
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await press("Memory", await until(() => $(".view:not([hidden]) .composer")));
  await ask("When do I sail?");
  await answered();
  await pause();
  expect(learned()).toEqual([]);
});

test("nothing is learned from a hidden chat, while it is written or later, and it can still use the memory", async () => {
  answer = reads(["Journal/Long.md"]);
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await press(/^Hidden/, $(".sidebar")!);
  type(await until(() => $<HTMLTextAreaElement>("[role=dialog] textarea")), "a fine passphrase");
  await press("Open", $("[role=dialog]")!);
  await press("New hidden chat");
  expect((await until(() => control("Memory", $(".view:not([hidden]) .composer")!))).getAttribute("aria-pressed")).toBe("true");
  await ask("When do I sail?");
  await answered();
  await pause();
  await press("New chat", $(".sidebar")!); // left for another one, which is when it would be read at once
  await pause();
  expect(learned()).toEqual([]);
});

test("a folder that is left out while the answer is written teaches nothing, and its name isn't told", async () => {
  let finish = () => {};
  const wait = new Promise<void>((r) => (finish = r));
  answer = reads(["Journal/Berth.md", "Clippings/Tax.md"], async () => (await wait, says("It is there.")));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("What is in Journal?");
  await until(() => bodies.filter((b) => !isLearning(b)).length === 3);
  await act(async () => leaveOut("v1", ["Journal"]));
  finish();
  await until(() => fromNotes().length === 1);
  await pause();
  expect(learned().map(words).join()).not.toMatch(/sloop|Journal/);
  expect(fromNotes()[0]).toContain("something else");
});

test("the same for one that was left out on another device meanwhile", async () => {
  let finish = () => {};
  const wait = new Promise<void>((r) => (finish = r));
  answer = reads(["Journal/Berth.md"], async () => (await wait, says("It is there.")));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("Where is it?");
  await until(() => bodies.length === 2);
  await allSaved();
  serverInUse().put("setting", "settings", { ...getSettings(), excluded: { v1: ["Journal"] } });
  finish();
  await answered();
  await pause(600);
  expect(learned()).toEqual([]);
});

test("a free model waits with both, since it can only be asked so often", async () => {
  learnWith(FREE);
  let finish = () => {};
  const wait = new Promise<void>((r) => (finish = r));
  answer = reads(["Journal/Long.md"], async () => (await wait, says("Every summer.")));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("When do I sail?");
  await until(() => bodies.length === 2);
  await pause();
  expect(learned()).toEqual([]);
  finish();
  await until(() => fromNotes().length === 1);
  await pause();
  expect(fromChat()).toEqual([]); // not before the chat was quiet for a minute
  expect(learned()[0].model).toBe(FREE);
});

test("when learning fails, the memory says why, until it works again", async () => {
  learns = () => new Response(JSON.stringify({ error: { message: "Insufficient credits", code: 402 } }), { status: 402 });
  answer = reads(["Journal/Berth.md"]);
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("Where is my sloop?");
  await answered();
  await press("Memory", $(".sidebar")!);
  await until(() => $(".sidebar .set-warning")?.textContent?.includes("It couldn’t learn the last time."));
  await press("Show as a graph");
  await until(() => $(".memory-view .set-warning")?.textContent?.includes("It couldn’t learn the last time."));
});

test("an empty memory says that chats were read and nothing was found", async () => {
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  await ask("What is 2 and 2?");
  await until(() => fromChat().length === 1);
  await press("Memory", $(".sidebar")!);
  const READ = "It has been through 1 chat so far and found nothing about you to keep.";
  await until(() => $(".sidebar")?.textContent?.includes(READ));
  await press("Show as a graph");
  await until(() => $(".memory-view")?.textContent?.includes(READ));
  await press("Settings", $(".memory-view")!);
  await until(() => $(".settings-body")?.textContent?.includes("Learn from the notes a chat opens"));
});

// ---- what counts as opened

const idx = buildNoteIndex("V", Object.keys(NOTES));
const question = (parts: object[] = []) => ({ id: "q", role: "user", parts: [...parts, { type: "text", text: "Where?" }] }) as unknown as UIMessage;
const reply = (...parts: object[]) => ({ id: "a", role: "assistant", parts }) as unknown as UIMessage;
const read = (path: string, content: string, more: object = {}) => ({ type: "tool-read_note", toolCallId: `t ${path}`, state: "output-available", input: { path }, output: { path, content, page: 1, pages: 1 }, ...more });
const search = (...found: { path: string; text: string }[]) => ({ type: "tool-search_notes", toolCallId: "s", state: "output-available", input: { query: "berth" }, output: found.map((f) => ({ heading: "", startLine: 1, endLine: 3, ...f })) });

test("of what a search finds, only the notes that the finished answer names count", () => {
  const parts = [search({ path: "Journal/Berth.md", text: "Oslo" }, { path: "Clippings/Tax.md", text: "tax" }), { type: "text", text: "Oslo (Journal/Berth.md)." }];
  expect(openedFor(question(), reply(...parts), false, idx)).toEqual([]);
  expect(openedFor(question(), reply(...parts), true, idx).map((o) => [o.path, o.text])).toEqual([["Journal/Berth.md", "Oslo"]]);
  // it was read as well, and once is enough
  expect(openedFor(question(), reply(read("Journal/Berth.md", "# Berth\nOslo"), ...parts), true, idx).map((o) => o.text)).toEqual(["# Berth\nOslo"]);
});

test("a note that is still being read, or couldn't be, isn't there yet", () => {
  expect(openedFor(question(), reply(read("Journal/Berth.md", "x", { state: "input-available", output: undefined }), read("Clippings/Tax.md", "x", { state: "output-error", output: undefined })), true, idx)).toEqual([]);
  expect(openedFor(question(), undefined, false, idx)).toEqual([]);
});

test("two notes are two, also with a model that gives every call the same id", () => {
  const same = ["Journal/Berth.md", "Clippings/Tax.md"].map((path) => ({ ...read(path, `# ${path}`), toolCallId: "call_0" }));
  expect(new Set(openedFor(question(), reply(...same), false, idx).map((o) => o.key)).size).toBe(2);
});

const opened = (path: string, text: string) => ({ key: path, path, text });

test("a note that didn't change isn't paid for twice, and a free model reads only so much", async () => {
  resetCatalogForTests();
  await refreshCatalog(true);
  const memory = await Memory.open(remote, key, 0);
  const asked: string[] = [];
  const run = async (model: string, id: string, ...what: { key: string; path: string; text: string }[]) => {
    along.read(id, { question: "Where?", opened: what, model, isOver: true });
    await until(() => !along.state.learning);
  };
  const along = new Along(
    memory,
    (signal, model) => ({ model, signal, ask: async (r) => (asked.push(r.prompt), { text: '{"steps":[]}', input: 1, output: 1, cost: 0, truncated: false }) }),
    () => false,
  );
  await run(PAID, "1", opened("a.md", "Oslo"));
  await run(PAID, "2", opened("a.md", "Oslo"));
  expect(asked).toHaveLength(1);
  await run(PAID, "3", opened("a.md", "Bergen"));
  expect(asked).toHaveLength(2);
  asked.length = 0;
  await run(FREE, "4", opened("b.md", "x".repeat(5 * BATCH)));
  expect(asked.join().match(/x{9,}/g)!.join("")).toHaveLength(MOST_FREE);
  along.close();
  along.read("5", { question: "Where?", opened: [opened("c.md", "New")], model: PAID, isOver: true });
  await pause(50);
  expect(asked.join()).not.toContain("New");
});

// ---- Thorough

const thorough = (report?: string) => ({ id: "a", role: "assistant", parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, ...(report && { report }) } }] }) as unknown as UIMessage;
const chat = (...messages: UIMessage[]) => ({ id: "c1", messages, createdAt: 1, updatedAt: 1_000, title: "", model: PAID, vaultLabel: "" });

test("a thorough answer is learned from as its report says it, also when the question was read before", () => {
  const messages = [question(), thorough("r1")];
  const reports = new Map([["r1", "You moved it to Oslo."]]);
  const material = materialIn(chat(...messages), EMPTY, reports)!;
  expect(material.text).toContain("You moved it to Oslo.");
  expect(material.upTo).toBe(markOf(messages[1]));
  for (const before of ["a", "a/"]) {
    const again = materialIn(chat(...messages), { ...EMPTY, seen: { c1: before } }, reports)!; // as it was before, and before its report
    expect(again.text).toMatch(/Where\?[^]*Oslo/);
  }
  expect(materialIn(chat(...messages), { ...EMPTY, seen: { c1: "a/r1" } }, reports)).toBeNull();
});

test("a plan that nobody said yes to isn't taken for an answer", () => {
  const at = { mine: new Set(["c1"]), active: null, busy: new Set<string>(), now: 2_000, pause: () => 0 };
  expect(nextToLearn([chat(question(), thorough())], EMPTY, at)!.wait).toBeGreaterThan(60_000);
  expect(nextToLearn([chat(question(), thorough("r1"))], EMPTY, at)!.wait).toBe(0);
});

test("of the notes of a report, what it found in them counts, with the quotes", () => {
  const found = { path: "Journal/Berth.md", claim: "It moved", quote: "to Oslo", line: 3 };
  const notes = [{ path: "Journal/Berth.md", status: "read", findings: [found] }, { path: "Clippings/Tax.md", status: "read", findings: [] }, { path: "Journal/Long.md", status: "waiting", findings: [] }];
  expect(openedForReport({ notes } as unknown as Report)).toEqual([{ key: "Journal/Berth.md", path: "Journal/Berth.md", text: '- It moved\n  "to Oslo"' }]);
});

// ---- the model that learns

test("the chosen model learns, whatever answers, and without a choice askvault takes one", async () => {
  await refreshCatalog(true);
  expect(teacherModel(FREE)).toBe(PAID);
  expect(teacherName(getSettings())).toBe("Steady");
  expect(whatItReads(getSettings())).toContain("Steady reads your question, the answer and the notes that were opened for it");
  learnWith("gone/model");
  expect(teacherModel(FREE)).toBe("gone/model"); // never swapped for one that nobody agreed to
  learnWith(null);
  expect(getSettings().memory).toEqual({ use: true, learn: true, since: 0 });
  expect(teacherModel(FREE)).toBe(FREE);
  expect(teacherName(getSettings())).toBe("a small model");
});

test("the model for learning is chosen in the settings, and says what it costs", async () => {
  learnWith(null);
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await press("Settings");
  await press("Memory", await until(() => $(".settings-nav")));
  const block = () => $$(".set-block").find((b) => b.textContent!.includes("Model for learning"))!;
  await until(() => block()?.textContent?.includes("askvault chooses"));
  await press(/Choose a model for learning|askvault chooses/, block());
  (await until(() => $(".switcher-menu [title='maker/steady']"))).click();
  await until(() => getSettings().memory.model === PAID);
  await until(() => /With Steady, learning costs about \$[\d.]+ for each answer, and at most about \$[\d.]+ when many notes/.test(block().textContent!));
  await press("Learn from the notes a chat opens");
  expect(getSettings().memory).toMatchObject({ model: PAID, notes: false });
  await press("Learn from the notes a chat opens");
  expect(getSettings().memory).not.toHaveProperty("notes");
});
