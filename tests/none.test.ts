/** askvault in a browser where the notes aren't open: everything answers, and the assistant knows. */

import { expect, test, vi } from "vitest";
import { hasNotes, NO_NOTES, noNotes } from "@/lib/engine/none";
import type { Engine } from "@/lib/engine/protocol";
import { ask, script, sent, user } from "./fake-chat";

/* eslint-disable @typescript-eslint/no-explicit-any */

test("every method answers, and only opening a note fails", async () => {
  const folder = { kind: "handle", handle: {} as FileSystemDirectoryHandle } as const;
  const calls: { [M in Exclude<keyof Engine, "onStatus">]: Parameters<Engine[M]> } = {
    configure: [{ excluded: [], embedding: { model: "a/b", providers: ["x"], allowTraining: false } }],
    sync: [], rebuild: [], status: [], facets: [], close: [],
    setFolder: [folder], search: ["harbour"], relevant: ["harbour"], findExact: ["harbour"], listNotes: [{}], related: ["a.md"], readNote: ["a.md"],
    estimateEmbedding: ["a/b"], recall: [[{ path: "a.md", was: "1" }]],
  };
  vi.stubGlobal("fetch", () => expect.fail("nothing is sent"));
  const answers: Record<string, unknown> = {};
  for (const [name, args] of Object.entries(calls)) answers[name] = await (noNotes as any)[name](...args).catch((err: Error) => err.message);
  const status = { state: "idle", notes: 0, sections: 0, embedded: 0, failed: [], message: NO_NOTES, updatedAt: 0 };
  expect(answers).toEqual({
    configure: undefined, close: undefined, sync: status, rebuild: status, status, setFolder: status,
    facets: { folders: [], tags: [] }, search: [], relevant: [], related: [], findExact: { matches: 0, notes: 0, hits: [] }, listNotes: { total: 0, notes: [] },
    readNote: "Your notes aren't open here.", estimateEmbedding: { sections: 0, tokens: 0, ready: true }, recall: [null],
  });
  expect(Object.keys(noNotes).sort()).toEqual([...Object.keys(calls), "onStatus"].sort());
  expect(noNotes.onStatus(() => {})()).toBeUndefined();
  expect(hasNotes(noNotes)).toBe(false);
});

const toolsIn = (body: any) => (body.tools ?? []).map((t: any) => t.function.name);

test("the assistant is told that it can't read the notes, and gets no tools for them", async () => {
  script({ text: "I can't read them here." });
  await ask([user("1", "When do we launch?")], { engine: noNotes, vaultId: "none" });
  expect(JSON.stringify(sent[0].messages[0])).toContain("The user's notes can't be read in this browser right now");
  expect(toolsIn(sent[0])).toEqual(["about_askvault", "ask_back"]);

  script({ text: "In spring." });
  await ask([user("1", "When do we launch?")]);
  expect(JSON.stringify(sent[0].messages[0])).not.toContain("can't be read in this browser");
  expect(toolsIn(sent[0])).toContain("read_note");
});

test("what was found before, where the notes were open, is still part of the chat", async () => {
  const before = {
    id: "2", role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "tool-read_note", toolCallId: "t1", state: "output-available", input: { path: "Work/Plan.md" }, output: { path: "Work/Plan.md", content: "Launch in spring.", page: 1, pages: 1, modifiedAt: "2024-03-01" } },
      { type: "step-start" },
      { type: "text", text: "In spring." },
    ],
  };
  script({ text: "As I said, in spring." });
  await ask([user("1", "When do we launch?"), before, user("3", "Are you sure?")], { engine: noNotes, vaultId: "none" });
  const words = JSON.stringify(sent[0].messages);
  expect(words).toContain("Are you sure?");
  expect(words).toContain("Launch in spring.");
  // but nothing from a folder that is left out by now
  await ask([user("1", "When do we launch?"), before, user("3", "Are you sure?")], { engine: noNotes, vaultId: "none", getLeftOut: () => ["Work"], getLeftOutAnywhere: () => ["Work"] });
  expect(JSON.stringify(sent[1].messages)).not.toContain("Launch in spring.");
});
