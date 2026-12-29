// @vitest-environment jsdom
/** The warning about quotes where the words aren't at hand: in a chat that was saved and opened again, and for what came from the memory. */

import "fake-indexeddb/auto";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect, test } from "vitest";
import { quotesNotFound } from "@/app/lib/quote-check";
import { listChats, putChat } from "@/lib/chats";
import { noNotes } from "@/lib/engine/none";
import { withNotes, withoutNotes, type Sources } from "@/lib/keep";
import { makeLock } from "@/lib/lock";
import { keepOpen } from "@/lib/lock-store";
import { LockedItems } from "@/lib/locked-items";
import { apply, EMPTY, type Graph, type Origin, type Step } from "@/lib/memory/graph";
import { Memory } from "@/lib/memory/memory";
import { saveSettings } from "@/lib/settings";
import { engineFor } from "./engine-fakes";
import { FakeRemote } from "./fake-remote";
import { sse, stubOpenRouter, until } from "./helpers";
import { chat } from "./storage-samples";
import { $, $$, ask, closeApp, control, MODELS, openApp, resetApp } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const BOAT = "Work/Boat.md";
const NOTE = "# Launch\nThe zebra boat sails to the far islands in spring.\n";
const RIGHT = `Your note says "The zebra boat sails to the far islands in spring" (${BOAT}:2).`;
const MADE_UP = "The zebra boat was sold to a dentist in Bergen";
const WRONG = `Your note says "${MADE_UP}" (${BOAT}:2).`;

const says = (text: string) => ({ type: "text", text });
const read = (content = NOTE) => ({ type: "tool-read_note", toolCallId: "t", state: "output-available", input: { path: BOAT }, output: { path: BOAT, content, page: 1, pages: 1, modifiedAt: "2026-01-02T00:00:00.000Z" } });
const question = (id: string, text = "When does the boat sail?") => ({ id, role: "user", parts: [says(text)] });
const answer = (id: string, parts: any[], metadata: object = {}) => ({ id, role: "assistant", metadata: { createdAt: "2026-12-01T10:00:00.000Z", ...metadata }, parts });
/** The first answer reads the note, and the later ones quote it. */
const messages = [question("q1"), answer("a1", [read(), says("It sails in spring.")]), question("q2"), answer("a2", [says(RIGHT)]), question("q3"), answer("a3", [says(WRONG)])] as unknown as UIMessage[];
const saved = (all = messages) => structuredClone(withoutNotes(all).messages);
const from = (engine: any): Sources => ({ engine, files: { open: async () => { throw new Error("no"); } } as any, picture: async () => null, leftOut: () => [] });
const found = (all: UIMessage[], memory?: Graph | null) => all.map((_, i) => quotesNotFound(all, i, memory)).filter((q) => q.length);

beforeEach(resetApp);
afterEach(closeApp);

test("a quote isn't called wrong before the text of the notes is back, and a made-up one is found as soon as it is", async () => {
  expect(found(messages)).toEqual([[MADE_UP]]);
  const early = saved();
  expect(found(early)).toEqual([]);
  const { engine } = await engineFor({ [BOAT]: NOTE });
  expect(found(await withNotes(early, from(engine)))).toEqual([[MADE_UP]]);
});

test("where the text can't be put back, nothing is said about any quote after it", async () => {
  expect(found(await withNotes(saved(), from(noNotes)))).toEqual([]);
  const { engine } = await engineFor({ [BOAT]: `Seen again in December.\n${NOTE}`, "b.md": "Nothing much happened today." });
  expect(found(await withNotes(saved([question("q"), answer("a", [read(), says(RIGHT + WRONG)])] as any), from(engine)))).toEqual([]);
  // what was said before that note was read can still be checked
  const first = [question("q0"), answer("a0", [{ ...read("Nothing much happened today."), input: { path: "b.md" }, output: { ...read().output, path: "b.md", content: "Nothing much happened today." } }, says(WRONG)])];
  expect(found(await withNotes(saved([...first, ...messages] as any), from(engine)))).toEqual([[MADE_UP]]);
});

test("what else isn't saved counts as well: the headings of a note, and what was looked up in the memory", () => {
  const failed = { type: "tool-read_note", toolCallId: "t", state: "output-error", input: { path: BOAT, heading: "Plans" }, errorText: `"${BOAT}" has no heading "Plans". Its headings are: Everything we decided in the long autumn` };
  const looked = { type: "tool-look_in_memory", toolCallId: "m", state: "output-available", input: { query: "Norway" }, output: { entries: [{ title: "Norway", text: "Wants to sail to Norway with Kim in June." }], total: 1 } };
  for (const [step, words] of [[failed, "Everything we decided in the long autumn"], [looked, "Wants to sail to Norway with Kim in June"]] as const) {
    const all = [question("q"), answer("a", [step, says(`Your note says "${words}" (${BOAT}).`)])] as unknown as UIMessage[];
    expect(found(all)).toEqual([]);
    expect(found(saved(all))).toEqual([]);
    expect(found([question("q"), answer("a", [step, says(WRONG)])] as any)).toEqual([[MADE_UP]]);
  }
});

const self: Origin = { kind: "self", id: "", title: "", at: 1 };
const at = (time: string) => Date.parse(`2026-12-01T${time}:00.000Z`);
const step = (g: Graph, time: string, ...steps: Step[]) => apply(g, steps, { from: self, now: at(time) });
const known = step(EMPTY, "09:00", { do: "add", id: "sea", kind: "theme", title: "Sailing" }, { do: "add", id: "june", kind: "point", parent: "sea", title: "Plans for June", text: "I want to sail to Norway with Kim in June." });
const recalled = (text: string) => [question("q", "What did I plan for June?"), answer("a", [says(text)], { recalled: ["june"] })] as unknown as UIMessage[];
const TOLD = 'You said "I want to sail to Norway with Kim in June" in an earlier chat.';
const NEVER_TOLD = `You said "${MADE_UP}" in an earlier chat.`;

test("words from the memory that went along with the question are known", () => {
  expect(found(recalled(TOLD), known)).toEqual([]);
  expect(found(recalled(NEVER_TOLD), known)).toEqual([[MADE_UP]]);
  // an entry that was changed or deleted since counts as it was then
  for (const later of [{ do: "change", id: "june", text: "Kim stays at home." }, { do: "delete", id: "june" }] as Step[]) {
    const now = step(known, "11:00", later);
    expect(found(recalled(TOLD), now)).toEqual([]);
    expect(found(recalled(NEVER_TOLD), now)).toEqual([[MADE_UP]]);
  }
});

test("while the memory is locked, or an entry can't be known any more, nothing is said, until it is open", () => {
  const all = recalled(NEVER_TOLD);
  expect(found(all, null)).toEqual([]);
  expect(found(all, EMPTY)).toEqual([]);
  expect(found(all, { ...step(known, "11:00", { do: "change", id: "june", text: "Kim stays at home." }), learned: [] })).toEqual([]);
  expect(found(all, known)).toEqual([[MADE_UP]]);
});

/** Opens a saved chat, and gives its answers with a warning once everything has had its time. */
async function warnings(title: string): Promise<string[]> {
  (await until(() => control(new RegExp(`^${title}`)))).click();
  await until(() => document.body.textContent!.includes(MADE_UP));
  await new Promise((r) => setTimeout(r, 400));
  return $$(".view:not([hidden]) .turn").filter((t) => t.querySelector(".quote-check")).map((t) => t.dataset.message!);
}

test("on the page: a chat that is opened again warns about the made-up quote alone", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat({ id: "c1", title: "Far islands", messages: messages as any }));
  await openApp({ notes: { [BOAT]: { date: "2026-01-02", text: NOTE } } });
  expect(await warnings("Far islands")).toEqual(["a3"]);
});

test("on the page: where the notes aren't, there is no warning at all", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat({ id: "c1", title: "Far islands", messages: messages as any }));
  await openApp({ notes: { "Else.md": { date: "2026-01-02", text: "Nothing much happened today." } } });
  expect(await warnings("Far islands")).toEqual([]);
});

test("on the page: a quote from the memory passes, and a made-up one doesn't", async () => {
  const remote = new FakeRemote();
  const { saved, key } = await makeLock("a fine passphrase", 100_000);
  await new LockedItems(remote, "lock").save("key", JSON.stringify(saved));
  await keepOpen(key, "ada", saved.salt, 60);
  const memory = await Memory.open(remote, key, 0);
  memory.steps([{ do: "add", id: "sea", kind: "theme", title: "Sailing" }, { do: "add", id: "june", kind: "point", parent: "sea", title: "Plans for June", text: "I want to sail to Norway with Kim in June." }], self);
  await memory.save();
  memory.close();
  saveSettings({ memory: { use: true, learn: false, since: 0 } });
  let text = TOLD;
  stubOpenRouter(MODELS, () => sse(text));
  await openApp({ remote });
  await until(() => control("Memory", $(".composer")!));
  await ask("What did I plan for June?");
  await until(() => $$(".msg-foot").length === 1);
  expect((await listChats())[0].messages[1].metadata).toMatchObject({ recalled: expect.arrayContaining(["june"]) });
  expect($(".quote-check")).toBeNull();
  text = NEVER_TOLD;
  await ask("And what else did I plan for June?");
  await until(() => $$(".msg-foot").length === 2);
  expect((await until(() => $(".quote-check"))).textContent).toContain(MADE_UP);
});
