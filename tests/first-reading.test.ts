/** Questions while the notes are still being read. The index is only in memory, so every visit begins like that. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { notesFor } from "@/lib/attach/links";
import { readLinks, type ReadFrom } from "@/lib/attach/resolve";
import type { Link } from "@/lib/attach/types";
import type { Engine } from "@/lib/engine/protocol";
import { withoutNotes } from "@/lib/keep";
import { OFF } from "./engine-fakes";
import { ask, chatWith, script, sent, user } from "./fake-chat";
import { BOAT, halfRead, type HalfRead } from "./half-read";
import { until } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
const QUESTION = [user("q", "When does the zebra boat sail?")];
const helps = { getHelps: () => ({ suggest: true, askBack: false }) };
/** What the model got from its tools, one per call. */
const results = (request = sent.at(-1)) => request.messages.filter((m: any) => m.role === "tool").map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
const pause = () => new Promise((r) => setTimeout(r, 60));
/** Counts who still listens to the engine. */
function counted(engine: Engine) {
  const on = { now: 0 };
  const onStatus: Engine["onStatus"] = (cb) => {
    const off = engine.onStatus(cb);
    on.now++;
    return () => (on.now--, off());
  };
  return { on, engine: { ...engine, onStatus } };
}

let half: HalfRead;
beforeEach(async () => {
  half = await halfRead();
});
afterEach(() => {
  vi.useRealTimers();
  half.goOn();
});

test.each([
  ["search_notes", { query: "zebra boat" }, BOAT],
  ["find_exact", { text: "zebra" }, BOAT],
  ["list_notes", { folder: "Work" }, BOAT],
  ["related_notes", { path: "Log/001.md" }, BOAT],
  ["read_note", { path: "harbour" }, "sails in spring"],
  ["suggest_thorough", { question: "What happened?", why: "It reads everything." }, '"notes":251'],
])("%s waits until every note has been read once", async (name, input, words) => {
  script({ calls: [[name, input]] }, { text: "done" });
  const answer = ask(QUESTION, { engine: half.engine, ...helps });
  await until(() => sent.length === 1);
  await pause();
  expect(sent).toHaveLength(1);
  half.goOn();
  await answer;
  expect(results()[0]).toContain(words);
  expect(results()[0]).not.toContain("still being read");
});

test("a note whose path is right is read at once", async () => {
  script({ calls: [["read_note", { path: "Log/001.md" }]] }, { text: "done" });
  await ask(QUESTION, { engine: half.engine });
  expect(results()[0]).toContain("Day 1. Nothing much happened.");
  expect(results()[0]).not.toContain("still being read");
});

const UNREAD = "The notes are still being read, 200 of 251 so far. This is only what is in those, so there can be more. Say so in your answer, and don't say that something isn't in the notes.";

test("a very large vault isn't waited for longer than half a minute, and the model is told how far the reading is", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
  const { engine, on } = counted(half.engine);
  script({ calls: [["search_notes", { query: "zebra boat" }]] }, { calls: [["find_exact", { text: "nothing much" }], ["list_notes", { folder: "Work" }], ["read_note", { path: "harbour" }], ["suggest_thorough", { question: "What happened?", why: "It reads everything." }]] }, { text: "done" });
  const send = await chatWith({ engine, ...helps });
  const answer = send(QUESTION);
  await until(() => sent.length === 1 && on.now);
  await vi.advanceTimersByTimeAsync(29_000);
  expect(sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1_500);
  // the next steps don't wait again
  const reply = await answer;
  expect(on.now).toBe(0);
  const [search, exact, list, read, card] = results();
  expect(JSON.parse(search)).toEqual([{ note: UNREAD }]);
  expect(JSON.parse(exact)).toMatchObject({ matches: 200, note: UNREAD });
  expect(JSON.parse(list)).toEqual({ total: 0, notes: [], note: UNREAD });
  expect(read).toContain('"harbour"');
  expect(read).toContain(UNREAD);
  expect(JSON.parse(card)).toEqual({ shown: false, why: `${UNREAD} No card was shown, since it isn't known yet how many notes it would be about.` });
  // what is kept of it looks as it always does
  expect(reply.parts.find((p: any) => p.type === "tool-search_notes").output).toEqual([]);
  // and a chat that is saved can still say what went wrong
  const { parts } = withoutNotes([{ ...reply, id: "a" }]).messages[0];
  expect(parts.find((p: any) => p.type === "tool-read_note")).toMatchObject({ errorText: '"harbour" isn\'t a Markdown note. askvault only reads .md files.' });
  // what was sent once is sent again in the same words, also with the next question
  expect(results(sent[1])).toEqual([search]);
  script({ text: "done" });
  half.goOn();
  await half.read;
  await send([...QUESTION, { ...reply, id: "a" }, user("q2", "And now?")]);
  expect(results()).toEqual([search, exact, list, read, card]);
});

test("a reading that fails ends the wait, and the model hears why", async () => {
  const { engine, folder } = await halfRead({ start: false });
  folder.revoked = true;
  script({ calls: [["search_notes", { query: "zebra boat" }]] }, { text: "done" });
  const answer = ask(QUESTION, { engine });
  await until(() => sent.length === 1);
  await pause();
  expect(sent).toHaveLength(1);
  await engine.configure(OFF);
  await engine.sync();
  await answer;
  expect(results()[0]).toContain("Not all of the notes could be read. askvault can no longer read this folder.");
  expect(results()[0]).toContain("This is only what is in those that were, so there can be more. Say so in your answer");
});

test("Stop ends the wait", async () => {
  const { engine, on } = counted(half.engine);
  script({ calls: [["search_notes", { query: "zebra boat" }]] }, { text: "done" });
  const stop = new AbortController();
  const answer = (await chatWith({ engine }))(QUESTION, stop.signal);
  await until(() => sent.length === 1 && on.now);
  stop.abort();
  await answer;
  expect(on.now).toBe(0);
  expect(sent).toHaveLength(1);
});

test("later changes don't make anything wait, but reading everything again does", async () => {
  half.goOn();
  await half.read;
  let goOn = () => {};
  half.folder.hold = () => new Promise<void>((r) => (goOn = r));
  half.folder.write("Log/new.md", "Something new.");
  const changes = half.engine.sync();
  script({ calls: [["search_notes", { query: "zebra boat" }]] }, { text: "done" });
  await ask(QUESTION, { engine: half.engine });
  expect(results()[0]).toContain(BOAT);
  goOn();
  await changes;

  let release = () => {};
  const free = new Promise<void>((r) => (release = r));
  half.folder.hold = () => free;
  const begun = new Promise<void>((r) => half.engine.onStatus((s) => s.updatedAt === null && r()));
  const again = half.engine.rebuild();
  await begun;
  script({ calls: [["search_notes", { query: "zebra boat" }]] }, { text: "done" });
  const answer = ask(QUESTION, { engine: half.engine });
  await until(() => sent.length === 1);
  await pause();
  expect(sent).toHaveLength(1);
  release();
  await Promise.all([again, answer]);
  expect(results()[0]).toContain(BOAT);
});

// ---- what is linked to a question ---------------------------------------------

const from = (engine: Engine) => ({ engine, files: {}, idx: null, getChat: async () => null, getReport: async () => null, sees: false, room: 10_000 }) as unknown as ReadFrom;
const linked = (link: Link) => [{ key: "k", token: "@Work", link }];
const WORK: Link = { kind: "folder", folder: "Work" };

test("a linked folder isn't called empty before its notes have been read", async () => {
  const read = readLinks(linked(WORK), from(half.engine));
  const covered = notesFor(linked(WORK), half.engine, null);
  await pause();
  half.goOn();
  expect(await read).toMatchObject([{ attached: [{ kind: "group", title: "Work", notes: 1 }] }]);
  expect(await covered).toEqual([BOAT]);
});

test("a linked folder that can't be counted yet says so", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const LATER = "The notes are still being read, 200 of 251 so far, so it isn't known yet which ones you linked. Try again in a moment.";
  const read = readLinks(linked(WORK), from(half.engine));
  const covered = expect(notesFor(linked({ kind: "tag", tag: "plan" }), half.engine, null)).rejects.toThrow(LATER);
  await vi.advanceTimersByTimeAsync(30_500);
  expect(await read).toMatchObject([{ attached: [], problem: LATER }]);
  await covered;
});
