// @vitest-environment jsdom
/** Thorough in the window with the real lib/analysis behind it, and a scripted model. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createAnalysis } from "@/lib/analysis";
import type { AskRequest } from "@/lib/analysis/ask";
import { listChats } from "@/lib/chats";
import { excludedIn, getSettings, leaveOut } from "@/lib/settings";
import { careful } from "./analysis-fakes";
import { allSaved, serverInUse } from "./fake-server";
import type { createFakeWorkspace } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, eventually, key, MODELS, openApp, press, resetApp, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
let bodies: any[];
let asked: AskRequest[];
let slow = 0;
let listing = 0; // how long a look at the list of notes takes
let hold: Promise<void> | null = null;
beforeEach(async () => {
  await resetApp();
  [slow, listing, hold, asked] = [0, 0, null, []];
  bodies = stubOpenRouter(MODELS, () => sse("Four berths.")) as any;
});
afterEach(async () => {
  await closeApp();
  vi.restoreAllMocks();
});

const front = () => $(".view:not([hidden])")!;
const box = () => front().querySelector<HTMLTextAreaElement>(".composer textarea")!;
const card = () => [...front().querySelectorAll<HTMLElement>(".thorough-answer")].at(-1);
const title = () => card()?.querySelector(".plan-title")?.textContent ?? "";
const makeNotes = () => ({
  "Work/a.md": { date: "2026-01-01", text: "# Pricing\n\nDecision: pricing goes up in May" },
  "Work/b.md": { date: "2026-01-02", text: "# Hiring\n\nDecision: hiring is paused until June" },
  "Private/diary.md": { date: "2026-01-03", text: "# Diary\n\nDecision: ZANZIBAR is the word for the safe" },
});
const real = (fake: ReturnType<typeof createFakeWorkspace>) => {
  const { readNote, listNotes } = fake.engine.engine;
  fake.engine.engine.listNotes = async (...a) => {
    if (listing) await new Promise((r) => setTimeout(r, listing));
    return listNotes(...a);
  };
  fake.engine.engine.readNote = async (...a) => {
    if (slow) await new Promise((r) => setTimeout(r, slow));
    return readNote(...a);
  };
  fake.workspace.analysis = createAnalysis(
    { engine: fake.engine.engine, vaultId: "fake", vaultLabel: "Fjord notes", getModel: () => "maker/steady", allowTraining: () => false, getLeftOut: () => excludedIn(getSettings(), "fake") },
    { ask: async (r) => (asked.push(r), await hold, careful(r)), wait: async () => {} },
  );
};
async function plan(question: string) {
  await press("Thorough", front());
  type(box(), question);
  await press("Find the notes to read", front());
  await until(title);
}

test("nothing is read for a chat that was deleted just after agreeing to run again", async () => {
  const notes = makeNotes();
  await openApp({ notes: notes as any, props: { pref: "maker/steady" }, prepare: real });
  await plan("decision pricing hiring");
  await press("Start reading", card());
  await until(() => $(".coverage"));
  await eventually(async () => (await listChats())[0]);
  notes["Work/a.md"].text += "\n\nDecision: and again in June";
  slow = 150; // a large vault: every note of the report is looked at first
  asked.length = 0;
  await press("Run again", card());
  await press(/^Yes, read/, await until(() => $(".agree")));
  await press(/^Delete chat/);
  await press("Delete?");
  await until(() => front().querySelector(".starter"));
  await new Promise((r) => setTimeout(r, 1500));
  expect(asked).toHaveLength(0);
});

test("nothing more is read for a chat that was deleted just after Continue", async () => {
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Work/${i}.md`, { date: "2026-01-01", text: `# Pricing ${i}\n\nDecision: pricing ${i} goes up in May` }]));
  await openApp({ notes: many as any, props: { pref: "maker/steady" }, prepare: real });
  let letGo = () => {};
  hold = new Promise((r) => (letGo = r));
  await plan("decision pricing");
  await press("Start reading", card());
  await until(() => asked.length === 4);
  await press("Pause", card());
  letGo();
  await until(() => control("Continue", card()));
  await eventually(async () => JSON.stringify((await listChats())[0]).includes('"report"'));
  await new Promise((r) => setTimeout(r, 200));
  const before = asked.length;
  listing = 200; // a large vault, whose list comes in many pages
  await press("Continue", card());
  await new Promise((r) => setTimeout(r, 30));
  await press(/^Delete chat/);
  await press("Delete?");
  await until(() => front().querySelector(".starter"));
  await new Promise((r) => setTimeout(r, 800));
  expect(await listChats()).toHaveLength(0);
  expect(asked).toHaveLength(before);
});

test("a linked note that is left out since isn't said to be read and sent in full", async () => {
  await openApp({ notes: makeNotes() as any, props: { pref: "maker/steady" }, prepare: real });
  await press("Thorough", front());
  type(box(), "What was decided in [[a]] and [[diary]]?");
  await new Promise((r) => setTimeout(r, 200));
  await press("Find the notes to read", front());
  await until(title);
  await eventually(async () => (await listChats())[0]);
  await closeApp();
  leaveOut("fake", ["Private"]);
  await openApp({ notes: makeNotes() as any, props: { pref: "maker/steady" }, prepare: real });
  await press(/^What was decided/, $(".sidebar")!);
  await until(() => /note/.test(title()));
  await press("Choose notes", card());
  await until(() => $(".plan-list li"));
  const listed = $$(".plan-list input").map((b) => b.getAttribute("aria-label"));
  expect(listed).not.toContain("Read Private/diary.md");
});

test("a follow-up doesn't carry a left-out quote while a rerun is paused", async () => {
  const notes = makeNotes();
  await openApp({ notes: notes as any, props: { pref: "maker/steady" }, prepare: real });
  await plan("decision zanzibar safe pricing");
  await press("Start reading", card());
  await until(() => $(".coverage"));
  leaveOut("fake", ["Private"]);
  type(box(), "And now?");
  key("Enter", {}, box());
  await until(() => bodies.length === 1);
  expect(JSON.stringify(bodies[0].messages)).not.toMatch(/Private\/|ZANZIBAR is/);
});

test("a folder left out after the plan leaves the card and its price", async () => {
  await openApp({ notes: makeNotes() as any, props: { pref: "maker/steady" }, prepare: real });
  await plan("decision zanzibar safe pricing hiring");
  const before = title();
  leaveOut("fake", ["Private"]);
  await new Promise((r) => setTimeout(r, 600));
  const said = title();
  await press("Start reading", card());
  await until(() => $(".coverage"));
  expect(said).toMatch(/^2 notes/);
});

test("a folder left out on another device during a run isn't sent any more", async () => {
  await openApp({ notes: makeNotes() as any, props: { pref: "maker/steady" }, prepare: real });
  await plan("decision zanzibar safe pricing hiring");
  let goOn = () => {};
  hold = new Promise((done) => (goOn = done));
  await press("Start reading", card());
  await until(() => asked.length >= 3);
  await allSaved();
  serverInUse().put("setting", "settings", { ...getSettings(), excluded: { fake: ["Private"] } });
  const { now } = Date;
  vi.spyOn(Date, "now").mockImplementation(() => now() + 20_000);
  const before = asked.length;
  goOn();
  await until(() => $(".coverage"));
  const later = JSON.stringify(asked.slice(before).map((r) => r.prompt));
  expect(later).toContain("hiring is paused");
  expect(later).not.toMatch(/ZANZIBAR|Private\//);
});
