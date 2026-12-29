/** What the assistant can do for the conversation itself: suggest a full read, and ask back. */
import { beforeEach, expect, test } from "vitest";
import { askedBackIn, suggestionIn } from "@/lib/chat-tools";
import type { Engine } from "@/lib/engine/protocol";
import { engineFor } from "./engine-fakes";
import { ask, script, sent, user } from "./fake-chat";

/* eslint-disable @typescript-eslint/no-explicit-any */
const notes = Object.fromEntries(
  Array.from({ length: 9 }, (_, i) => [`${i < 7 ? "Journal" : "Work"}/Day ${i}.md`, `---\ndate: 2026-0${i + 1}-02\ntags: sea\n---\n# Day ${i}\nThe harbour was quiet.`]),
);
let engine: Engine;
beforeEach(async () => {
  engine = (await engineFor(notes)).engine as unknown as Engine;
});
const suggest = { question: "How did the harbour change?", why: "Nine notes talk about it." };
const back = { question: "Which harbour?", choices: ["The old one", "The new one"] };
const parts = (reply: any) => reply.parts as any[];
const names = (i = 0) => sent[i].tools.map((t: any) => t.function.name);
const system = () => JSON.stringify(sent[0].messages[0]);

test("a suggestion counts the notes it is about, inside the person's own limits", async () => {
  script({ calls: [["suggest_thorough", { ...suggest, folder: "Journal", after: "2026-02-01" }]] }, { text: "Here is what I found." });
  const reply = await ask([user("1", "How did it change?")], { engine, getFilters: () => ({ tags: ["sea"] }) });
  expect(suggestionIn(parts(reply))).toEqual({ ...suggest, notes: 6, filters: { folder: "Journal", tags: ["sea"], after: "2026-02-01" } });
  expect(sent).toHaveLength(2); // the answer goes on after it
});

test("few notes, other limits or only what was linked: the assistant is told to go on by itself", async () => {
  const said = async (input: object, opts = {}) => {
    script({ calls: [["suggest_thorough", { ...suggest, ...input }]] }, { text: "ok" });
    const reply = await ask([user("1", "q")], { engine, ...opts });
    expect(suggestionIn(parts(reply))).toBeNull();
    return parts(reply).find((p) => p.type === "tool-suggest_thorough").output.why;
  };
  expect(await said({ folder: "Work" })).toContain("only 2 notes");
  expect(await said({ folder: "Work" }, { getFilters: () => ({ folder: "Journal" }) })).toContain("only 0 notes");
  expect(await said({}, { getOnly: () => ({ paths: ["Work/Day 8.md"] }), getLinked: () => ["Work/Day 8.md"] })).toContain("what they linked");
});

test("asking back ends the answer", async () => {
  script({ text: "That can mean two things.", calls: [["ask_back", back]] }, { text: "never sent" });
  const reply = await ask([user("1", "What about the harbour?")], { engine });
  expect(sent).toHaveLength(1);
  expect(askedBackIn(parts(reply))).toEqual(back);
});

test("it asks once: after the person has answered, it has to answer too", async () => {
  script({ calls: [["ask_back", back]] });
  const first = await ask([user("1", "What about the harbour?")], { engine });
  script({ calls: [["ask_back", { ...back, question: "Really?" }]] }, { text: "The old one was quiet." });
  const second = await ask([user("1", "What about the harbour?"), first as any, user("2", "The old one")], { engine });
  expect(askedBackIn(parts(second))).toBeNull();
  expect(sent).toHaveLength(2);
  expect(parts(second).at(-1).text).toBe("The old one was quiet.");
  // and after that it may ask again
  script({ calls: [["ask_back", back]] }, { text: "never sent" });
  const third = await ask([user("1", "What about the harbour?"), first as any, user("2", "The old one"), second as any, user("3", "And the ferry?")], { engine });
  expect(askedBackIn(parts(third))).toEqual(back);
});

test("each can be switched off, and then the assistant doesn't hear of it", async () => {
  script({ text: "ok" });
  await ask([user("1", "q")], { engine, getHelps: () => ({ suggest: false, askBack: false }) });
  expect(names()).not.toContain("ask_back");
  expect(names()).not.toContain("suggest_thorough");
  expect(system()).toContain("suggest Thorough, the button");
  expect(system()).not.toContain("ask_back");
  script({ text: "ok" });
  await ask([user("1", "q")], { engine });
  expect(names()).toEqual(expect.arrayContaining(["ask_back", "suggest_thorough"]));
  expect(system()).toContain("call suggest_thorough");
});

test("a chat that used them goes on after they are switched off", async () => {
  script({ calls: [["ask_back", back]] });
  const first = await ask([user("1", "What about the harbour?")], { engine });
  script({ text: "ok" });
  await ask([user("1", "What about the harbour?"), first as any, user("2", "The old one")], { engine, getHelps: () => ({ suggest: false, askBack: false }) });
  expect(sent[0].messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
});

test("damaged ones from a saved chat aren't shown", () => {
  const done = { state: "output-available", input: suggest, output: { shown: true, notes: 9, filters: {} } };
  expect(suggestionIn([{ type: "tool-suggest_thorough", ...done }])).toMatchObject({ notes: 9 });
  expect(suggestionIn([{ type: "tool-suggest_thorough", ...done, input: {} }, { type: "tool-suggest_thorough", ...done, output: { shown: true, notes: "9" } }, null])).toBeNull();
  expect(askedBackIn([{ type: "tool-ask_back", state: "output-available", input: { question: "Which?", choices: ["One"] }, output: { asked: true } }])).toBeNull();
});
