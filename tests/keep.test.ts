/** Saved chats hold no text of notes, and get it back when the notes are still the same. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { UIMessage } from "ai";
import { beforeEach, expect, test, vi } from "vitest";
import { seenIn } from "@/app/lib/seen-text";
import { forModel } from "@/lib/attach/send";
import { attachedSchema } from "@/lib/attach/schema";
import { linksOf } from "@/lib/attach/links";
import { readLinks } from "@/lib/attach/resolve";
import type { Attached } from "@/lib/attach/types";
import { makeBackup, makeRescue, readBackup } from "@/lib/backup";
import { deleteChat, getChat, getPicture, putChat, renameChat, saveTurn } from "@/lib/chats";
import type { Engine } from "@/lib/engine/protocol";
import { NOT_KEPT, withNotes, withoutMarks, withoutNotes, type Sources } from "@/lib/keep";
import { PIECES, TOOLS } from "@/lib/keep-shapes";
import { checkChat } from "@/lib/records";
import { engineFor, OFF } from "./engine-fakes";
import { allSaved, serverInUse, startDesk } from "./fake-server";
import { ask, script, sent } from "./fake-chat";
import { createFakeFiles } from "./fake-workspace";
import { chat } from "./storage-samples";

vi.mock("@/lib/attach/pictures", async (original) => ({
  ...(await original<typeof import("@/lib/attach/pictures")>()),
  readPicture: vi.fn(async (file: File) => ({ url: `data:image/jpeg;base64,${btoa(await file.text())}`, width: 40, height: 30, tokens: 9 })),
}));
vi.mock("@/lib/attach/documents", async (original) => ({
  ...(await original<typeof import("@/lib/attach/documents")>()),
  readPdf: vi.fn(async (file: File) => {
    const text = await file.text();
    if (!text.startsWith("scan")) return { text: `[Page 1]\n${text}`, pages: 1, pictures: [] };
    return { text: "", pages: 2, pictures: [1, 2].map((page) => ({ page, url: `data:image/jpeg;base64,${btoa(`${text} ${page}`)}`, width: 10, height: 10, tokens: 5 })) };
  }),
}));

/* eslint-disable @typescript-eslint/no-explicit-any */

const long = Array.from({ length: 1400 }, (_, i) => `Entry ${i} about the zinnia bed.`).join("\n");
const VAULT = {
  "Work/Plan.md": "---\ntags: plan\n---\n# Plan\n\nThe marigold budget is 400.\n\n## Quince costs\n\nTwo fig trees.\n",
  "Garden/Log.md": long,
  "Private/Diary.md": "# Diary\n\nI hid the saffron.",
};
const FILES = { "Work/photo.png": "peony pixels", "Work/tax.pdf": "The dahlia invoice", "Work/scan.pdf": "scan of an iris" };
/** One from each note or file above. None of them may be saved. */
const WORDS = ["marigold", "Quince costs\\n", "fig trees", "zinnia", "saffron", "dahlia", ...["peony pixels", "scan of an iris 1"].map((s) => btoa(s).slice(0, 12))];
const OUTSIDE = `data:image/png;base64,${btoa("holiday photo")}`;

const files = createFakeFiles(FILES);
const answer = (...parts: any[]) => ({ id: crypto.randomUUID(), role: "assistant", metadata: { createdAt: "2026-05-05T10:00:00.000Z", model: "a/b", vaultId: "here" }, parts }) as UIMessage;
const question = (parts: any[], metadata: object = {}) => ({ id: crypto.randomUUID(), role: "user", metadata: { createdAt: "2026-05-05T09:59:00.000Z", ...metadata }, parts }) as UIMessage;
const step = (name: string, input: object, output: unknown) => ({ type: `tool-${name}`, toolCallId: crypto.randomUUID(), state: "output-available", input, output });
const attached = (data: unknown) => ({ type: "data-attached", data });

/** A chat with every kind of part, each made by the real thing. */
async function everything() {
  const { engine, vault } = await engineFor(VAULT);
  const it = engine as unknown as Engine;
  const from = { engine: it, files, idx: null, getChat: async () => null, getReport: async () => null, sees: true, room: 100_000, vaultId: "here" };
  const link = (link: any) => ({ key: "", link });
  const linked = await readLinks(
    [
      link({ kind: "note", path: "Work/Plan.md" }),
      link({ kind: "note", path: "Work/Plan.md", heading: "Quince costs" }),
      link({ kind: "lines", path: "Work/Plan.md", startLine: 6, endLine: 6, text: "marigold budget" }),
      link({ kind: "folder", folder: "Work" }),
      link({ kind: "file", path: "Work/photo.png" }),
      link({ kind: "file", path: "Work/tax.pdf" }),
      link({ kind: "file", path: "Work/scan.pdf" }),
      link({ kind: "dropped", id: "d", file: new File(["From a friend: tulips"], "letter.txt") }),
      link({ kind: "kept", id: "k", attached: [{ kind: "picture", title: "beach.png", tokens: 9, url: OUTSIDE, width: 4, height: 3 }] }),
    ],
    from,
  );
  expect(linked.map((r) => r.problem)).toEqual(linked.map(() => undefined));
  const thorough = { key: JSON.stringify(["lines", "Work/Plan.md", 10, 10, "fig trees"]), link: { kind: "lines", path: "Work/Plan.md", startLine: 10, endLine: 10, text: "fig trees" } };
  const messages = [
    question([{ type: "text", text: "What does it cost?" }, ...linked.flatMap((r) => r.attached).map(attached)], { vaultId: "here", filters: { folder: "Work" } }),
    answer(
      { type: "step-start" },
      { type: "reasoning", text: "The note says marigold and saffron.", providerMetadata: { openrouter: { reasoning_details: ["zinnia"] } } },
      step("search_notes", { query: "marigold".slice(0, 3), limit: 3 }, await it.search("marigold", { limit: 3 })),
      step("search_notes", { query: "costs" }, await it.search("zinnia", { limit: 2 })),
      step("find_exact", { text: "fig" }, await it.findExact("fig")),
      step("read_note", { path: "Work/Plan.md" }, await it.readNote("Work/Plan.md")),
      step("read_note", { path: "Garden/Log.md", page: 2 }, await it.readNote("Garden/Log.md", { page: 2 })),
      step("read_note", { path: "Private/Diary.md" }, await it.readNote("Private/Diary.md")),
      step("search_vault", { query: "old" }, [{ path: "Work/Plan.md", matches: [{ line: 10, text: "Two fig trees." }] }]),
      step("list_notes", { folder: "Work" }, await it.listNotes({ folder: "Work" })),
      step("related_notes", { path: "Work/Plan.md" }, [{ path: "Garden/Log.md", title: "Log", why: "links to" }]),
      step("search_web", { query: "fig prices" }, { searched: "fig prices", pages: [{ title: "Figs", url: "https://figs.example", text: "A fig is cheap" }], cost: 0.007, left: 2 }),
      step("about_askvault", {}, { app: { name: "askvault" } }),
      { ...step("read_note", { path: "Work/Plan.md", heading: "Nope" }, null), state: "output-error", errorText: '"Work/Plan.md" has no heading "Nope". Its headings are: "Quince costs", "saffron".', rawInput: "zinnia" },
      { ...step("read_note", { path: "x.md" }, null), state: "output-error", errorText: 'There is no note at "x.md". It may have been moved or deleted.' },
      { ...step("search_notes", { query: "q" }, null), state: "output-error", errorText: "Something else about the marigold" },
      step("look_in_memory", { query: "garden" }, { entries: [{ title: "Loves saffron", text: "zinnia", who: "concluded", date: "2026-01-01" }], total: 4 }),
      { ...step("look_in_memory", {}, null), state: "output-error", errorText: "It broke at saffron" },
      ...WHOLE,
      step("read_minds", { mind: "saffron" }, { text: "zinnia" }),
      { type: "dynamic-tool", toolName: "guess", toolCallId: "g", state: "output-available", input: { a: "saffron" }, output: "dahlia" },
      { type: "data-later", data: "marigold" },
      { type: "source-document", title: "saffron" },
      { type: "text", text: "It costs four hundred.", state: "done", providerMetadata: { x: { note: "marigold" } } },
    ),
    question([{ type: "text", text: "Read it all" }], { thorough: true, links: [thorough], secret: "saffron" }),
    answer({ type: "data-thorough", data: { scope: { kind: "notes", paths: ["Work/Plan.md"] }, linked: ["Work/Plan.md"], note: "marigold" } }),
  ];
  const sources: Sources = { engine: it, files, picture: async (id) => (await getPicture("a-chat-id", id)) ?? null, leftOut: () => [] };
  return { messages, engine, vault, sources, linked: linked.flatMap((r) => r.attached) };
}
/** What the person and the assistant said to each other through a tool is saved as it is. */
const WHOLE = [
  step("remember", { what: "Ada prefers tea." }, { changed: ["Added: Prefers tea"] }),
  step("remember", { what: "Ada is Ada." }, { changed: [], note: "Nothing was changed." }),
  step("suggest_thorough", { question: "How did it change?", why: "It reads all of them.", folder: "Work" }, { shown: true, notes: 12, filters: { folder: "Work", tags: ["a"] } }),
  step("suggest_thorough", { question: "How?", why: "All." }, { shown: false, why: "There are only 2 notes in there." }),
  step("ask_back", { question: "Which garden?", choices: ["Home", "Work"] }, { asked: true }),
  step("ask_back", { question: "Which?", choices: ["A", "B"] }, { asked: false, why: "You asked back just before this." }),
];
const textsIn = (messages: UIMessage[]) => JSON.stringify(messages);
const countOf = (messages: UIMessage[]) => textsIn(messages).split(JSON.stringify(NOT_KEPT).slice(1, -1)).length - 1;

beforeEach(async () => {
  await startDesk();
  script({ text: "ok" });
});

test("nothing of a note is saved, and everything else is", async () => {
  const { messages } = await everything();
  for (const word of WORDS) expect(textsIn(messages)).toContain(word); // or this would prove nothing
  const { messages: saved, pictures } = withoutNotes(messages);
  const json = textsIn(saved);
  for (const word of WORDS) expect(json).not.toContain(word);
  expect(json).not.toContain(OUTSIDE);
  expect(pictures).toEqual([{ id: expect.stringMatching(/^\d+\.[a-z0-9-]+$/), url: OUTSIDE }]);

  for (const stays of ["What does it cost?", "It costs four hundred.", "A fig is cheap", "From a friend: tulips", "https://figs.example", "Garden/Log.md", "links to", "There is no note at"]) expect(json).toContain(stays);
  expect(json).toContain('\\"Work/Plan.md\\" has no heading \\"Nope\\"."');
  expect(saved[1].parts).toEqual(expect.arrayContaining(WHOLE));
  expect(json).toContain("what is in the memory isn't saved with a chat");
  expect(checkChat(chat({ messages: saved }))).not.toBeNull();
  expect(saved.map((m) => m.id)).toEqual(messages.map((m) => m.id));
  expect(saved[0].metadata).toEqual(messages[0].metadata);
});

test("saving twice gives the same, and the messages on the screen don't change", async () => {
  const { messages } = await everything();
  const before = textsIn(messages);
  const once = withoutNotes(messages);
  expect(textsIn(messages)).toBe(before);
  const twice = withoutNotes(structuredClone(once.messages));
  expect(twice).toEqual({ messages: once.messages, pictures: [] });
});

test("what is still the same is put back, and the array stays the same when nothing is missing", async () => {
  const { messages, sources } = await everything();
  const saved = structuredClone(withoutNotes(messages).messages);
  await putChat(chat({ id: "a-chat-id", messages }));
  const whole = await withNotes(saved, sources);
  const asBefore = (m: UIMessage) => m.parts.filter((p) => p.type.startsWith("tool-") && (p as any).state === "output-available" && !["tool-read_minds", "tool-look_in_memory"].includes(p.type)).map((p) => (p as any).output);
  const plain = (outputs: any[]) => outputs.map((o) => (Array.isArray(o) ? o.map(({ heading: _, ...h }: any) => h) : o));
  expect(plain(asBefore(whole[1]))).toEqual(plain(asBefore(messages[1])));
  expect((whole[1].parts as any[]).find((p) => p.type === "tool-search_notes").output[0].heading).toBe("Plan");
  expect(whole[0]).toEqual(messages[0]);
  expect(whole[2].metadata).toMatchObject({ links: (messages[2].metadata as any).links });
  expect(countOf(whole)).toBe(3); // the unknown tools, and an error
  expect(textsIn(whole)).toContain("what is in the memory isn't saved with a chat"); // nobody puts that back
  expect(await withNotes(messages, sources)).toBe(messages);
  const again = await withNotes(whole, sources);
  expect(again).toBe(whole);
});

test("what changed, moved, was deleted or is left out stays away, without a crash or a false alarm", async () => {
  const { messages, sources, engine, vault } = await everything();
  const saved = withoutNotes(messages).messages;
  vault.write("Work/Plan.md", VAULT["Work/Plan.md"].replace("400", "900"));
  vault.files.delete("Garden/Log.md");
  await engine.configure({ ...OFF, excluded: ["Private"] });
  const now = await withNotes(saved, { ...sources, files: createFakeFiles({ ...FILES, "Work/photo.png": "another" }) });
  const json = textsIn(now);
  for (const word of ["marigold budget is", "zinnia", "saffron", btoa("peony pixels").slice(0, 12), btoa("another").slice(0, 8)]) expect(json).not.toContain(word);
  expect(json).toContain("Two fig trees."); // these lines are still the same
  expect(seenIn(now[1]).cut).toBe(true);
  expect(seenIn(now[0]).cut).toBe(true);

  const none = await withNotes(saved, { ...sources, leftOut: () => ["Work", "Garden", "Private"] });
  expect(textsIn(none)).not.toContain("fig trees");
});

test("while the settings aren't loaded nothing of the vault is put back, and a broken engine breaks nothing", async () => {
  const { messages, sources } = await everything();
  const saved = withoutNotes(messages).messages;
  const recall = vi.fn(sources.engine.recall);
  const open = vi.fn(sources.files.open);
  const unknown = { ...sources, engine: { recall }, files: { open }, leftOut: () => { throw new Error("not loaded"); } };
  expect(await withNotes(saved, unknown)).toBe(saved);
  expect(recall).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  const broken: Sources = { engine: { recall: async () => { throw new Error("closed"); } }, files: { open: async () => { throw new Error("gone"); } }, picture: async () => { throw new Error("offline"); }, leftOut: () => [] };
  expect(await withNotes(saved, broken)).toBe(saved);
});

test("a new tool, or a new kind of piece, has to be decided about here", () => {
  const code = readdirSync("lib", { recursive: true, encoding: "utf8" }).filter((path) => /\.tsx?$/.test(path)).map((path) => readFileSync(join("lib", path), "utf8"));
  const made = code.flatMap((text) => [...text.matchAll(/(\w+)(?::| =) tool\(/g)].map((m) => m[1]));
  expect(made.length).toBeGreaterThan(10);
  expect(code.join("\n").match(/\b(?:tool|dynamicTool)\(/g)).toHaveLength(made.length); // none is made in another way
  expect(Object.keys(TOOLS).sort()).toEqual([...new Set(made), "search_vault"].sort());
  const kinds = attachedSchema.options.flatMap((o) => [...((o.shape.kind as any).values ?? (o.shape.kind as any).options)]);
  expect(Object.keys(PIECES).sort()).toEqual([...new Set(kinds)].sort());
});

test("an answer that was only thoughts stays, without them", () => {
  const { messages } = withoutNotes([answer({ type: "step-start" }, { type: "reasoning", text: "marigold" })]);
  expect(messages[0].parts).toEqual([{ type: "step-start" }, { type: "reasoning", text: "" }]);
});

test("the model gets the text again after the chat was reopened, or hears that it is gone", async () => {
  const { messages, sources } = await everything();
  const saved = withoutNotes(messages.slice(0, 2)).messages;
  const next = question([{ type: "text", text: "And now?" }]);
  await ask([...saved, next], { engine: sources.engine as Engine, sources, vaultId: "here" });
  const first = JSON.stringify(sent.at(-1));
  for (const word of ["marigold", "fig trees", "dahlia"]) expect(first).toContain(word);
  expect(first).not.toContain('\\"was\\"');

  await ask([...saved, next], { engine: sources.engine as Engine, sources: { ...sources, leftOut: () => ["Work", "Garden", "Private"] }, vaultId: "here" });
  const second = JSON.stringify(sent.at(-1));
  expect(second).toContain("askvault doesn't save the text of notes");
  expect(second).toContain("the file has changed or is gone");
  expect(second).not.toContain('\\"was\\"');
  expect(withoutMarks(saved).every((m) => m.role === "user" || !/"was"/.test(JSON.stringify(m.parts)))).toBe(true);
  const [picture] = forModel(question([attached({ kind: "picture", title: "a.png", tokens: 1, width: 1, height: 1, was: "1.a-b" })]), { sees: true }).parts.slice(1) as any[];
  expect(picture.text).toContain("can't be opened now");
});

test("the whole way into the database: no text of a note, whatever changes the chat", async () => {
  const { messages } = await everything();
  await saveTurn({ id: "a-chat-id", messages, model: "a/b", vaultLabel: "V", events: [{ id: "e", kind: "error", reason: "It failed", detail: "Response: marigold", afterId: null }] });
  await renameChat("a-chat-id", "Costs");
  await putChat(chat({ id: "b-chat-id", messages, note: "marigold" } as any));
  await readBackup({ chats: [chat({ id: "c-chat-id", messages })] });
  await allSaved();
  const server = serverInUse();
  expect(server.ids("chat")).toHaveLength(3);
  for (const word of WORDS) expect(server.everything()).not.toContain(word);
  expect((await getChat("a-chat-id"))!.events).toEqual([{ id: "e", kind: "error", reason: "It failed", afterId: null }]);

  const backup = JSON.stringify(await makeBackup({ withHidden: true }));
  for (const word of WORDS) expect(backup).not.toContain(word);
  expect(backup.split(OUTSIDE)).toHaveLength(4); // but the pictures from outside are in it, once for each chat
});

test("a picture from outside the vault is saved beside its chat, and goes with it", async () => {
  const server = serverInUse();
  const beach = (url: string): Attached => ({ kind: "picture", title: "beach.png", tokens: 9, url, width: 4, height: 3 });
  const asks = question([{ type: "text", text: "Where is this?" }, attached(beach(OUTSIDE))]);
  const other = `data:image/png;base64,${btoa("second photo")}`;
  const later = question([{ type: "text", text: "And this?" }, attached(beach(other))]);
  const save = (messages: UIMessage[], id = "chat-one-1") => saveTurn({ id, messages, model: "a/b", vaultLabel: "V" });
  await save([asks, later]);
  await save([asks], "chat-one-2"); // begins with the same eight characters
  await allSaved();
  expect(server.ids("picture")).toHaveLength(2);
  expect(server.ids("picture").every((id) => id.startsWith("chat-one-"))).toBe(true);
  expect(JSON.stringify(server.data("chat", "chat-one-1"))).not.toContain("base64");
  expect(await getPicture("chat-one-1", withoutNotes([asks]).pictures[0].id)).toBe(OUTSIDE);

  await save([asks]);
  await vi.waitFor(() => expect(server.ids("picture")).toHaveLength(1));
  await deleteChat("chat-one-1");
  await new Promise((r) => setTimeout(r, 30));
  await allSaved();
  expect(server.ids("picture")).toHaveLength(1); // the other chat still shows it
  await deleteChat("chat-one-2");
  await vi.waitFor(() => expect(server.ids("picture")).toHaveLength(0));
});

test("an export leaves nothing out without a word", async () => {
  const { messages } = await everything();
  await putChat(chat({ id: "a-chat-id", messages }));
  await allSaved();
  const server = serverInUse();
  await startDesk(server);
  server.offline = true;
  await expect(makeBackup({ withHidden: true })).rejects.toThrow();
});

test("while the database is away, a file still has all that is in this tab, and says how many pictures it lacks", async () => {
  const beach = (url: string): Attached => ({ kind: "picture", title: "beach.png", tokens: 9, url, width: 4, height: 3 });
  const about = (url: string) => [question([{ type: "text", text: "Where is this?" }, attached(beach(url))])];
  await saveTurn({ id: "chat-old", messages: about(OUTSIDE), model: "a/b", vaultLabel: "V" });
  await allSaved();
  const server = serverInUse();
  await startDesk(server); // a tab that hasn't shown the old picture
  await getChat("chat-old");
  server.problem = "database";
  const fresh = `data:image/png;base64,${btoa("a new photo")}`;
  await saveTurn({ id: "chat-new", messages: about(fresh), model: "a/b", vaultLabel: "V" });
  const { file, missing } = await makeRescue();
  expect(file.chats.map((c) => c.id).sort()).toEqual(["chat-new", "chat-old"]);
  expect(JSON.stringify(file)).toContain(fresh);
  expect(JSON.stringify(file)).not.toContain(OUTSIDE);
  expect(missing).toBe(1);
});

test("a question can be edited after its notes changed", async () => {
  const { messages, engine, vault } = await everything();
  const piece = (withoutNotes(messages).messages[0].parts as any[]).find((p) => p.data?.startLine)!.data;
  const from = { engine: engine as unknown as Engine, files, idx: null, getChat: async () => null, getReport: async () => null, sees: true, room: 10_000 };
  const [again] = await readLinks(linksOf([piece]), from);
  expect((again.attached[0] as any).text).toBe("marigold budget");
  vault.write("Work/Plan.md", "# Plan\n\nAll new.");
  await engine.sync();
  const [gone] = await readLinks(linksOf([piece]), from);
  expect(gone).toMatchObject({ attached: [], problem: 'What you selected in "Plan" has changed since. Select it again.' });
});

test("a note that is dropped as a file counts as the note it is", async () => {
  const { engine } = await engineFor(VAULT);
  const idx = { vault: "v", byName: new Map([["plan", "Work/Plan.md"]]), longest: 9 };
  const from = { engine: engine as unknown as Engine, files, idx, getChat: async () => null, getReport: async () => null, sees: true, room: 10_000 };
  const drop = (body: string, name: string) => ({ key: name, link: { kind: "dropped" as const, id: name, file: new File([body], name) } });
  const reads = await readLinks([drop(VAULT["Work/Plan.md"], "Plan.md"), drop("Another plan", "Plan.md"), drop(FILES["Work/tax.pdf"], "tax.pdf"), drop("Another invoice", "tax.pdf")], from);
  expect(reads.map((r) => (r.attached[0] as any).path)).toEqual(["Work/Plan.md", undefined, "Work/tax.pdf", undefined]);
});
