// @vitest-environment jsdom
/** Thorough inside the chat: the plan, the reading and the report are all the answer to a question. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Report, RunPlan } from "@/lib/analysis/types";
import { getChat, listChats, putChat, type StoredChat } from "@/lib/chats";
import { leaveOut } from "@/lib/settings";
import { applyLocal } from "@/lib/storage/local";
import { toRecord } from "@/lib/storage/records";
import { thoroughIn } from "@/lib/thorough";
import { FAKE_NOTES } from "./fake-notes";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, eventually, key, listCompanies, MODELS, openApp, press, resetApp, type } from "./ui-app";

let bodies: { model: string; messages: { role: string; content: unknown }[] }[];
let reply: () => Response;
beforeEach(async () => {
  await resetApp();
  reply = () => sse("Four berths.");
  bodies = stubOpenRouter(MODELS, () => reply()) as typeof bodies;
});
afterEach(closeApp);

const SYNC = "Projects/Harbour app/Offline sync.md";
const QUESTION = "every decision about the harbour app";
const front = () => $(".view:not([hidden])")!;
const box = () => front().querySelector<HTMLTextAreaElement>(".composer textarea")!;
const card = () => [...front().querySelectorAll<HTMLElement>(".thorough-answer")].at(-1);
const title = () => card()?.querySelector(".plan-title")?.textContent ?? "";
const fact = (name: string) => [...(card()?.querySelectorAll(".run-facts > div") ?? [])].find((d) => d.querySelector("dt")!.textContent === name)?.querySelector("dd")?.textContent;
const rows = () => $$(".plan-list li");
const paths = () => $$(".plan-list input").map((b) => b.getAttribute("aria-label")!.replace("Read ", ""));
const tick = (path: string) => $<HTMLInputElement>(`.plan-list input[aria-label="Read ${path}"]`)!;
const model = () => ({ pref: "maker/steady" });

/** Asks a question in Thorough, and waits for the plan. */
async function plan(question = QUESTION) {
  await press("Thorough", front());
  type(box(), question);
  await press("Find the notes to read", front());
  await until(title);
}
async function choose() {
  await press("Choose notes", card());
  await until(() => $(".to-read .plan-list li"));
}
const start = async () => void (await press("Start reading", card()));
const finished = async (opts: Parameters<typeof openApp>[0] = {}) => {
  const fake = await openApp(opts);
  await plan();
  await start();
  await until(() => $(".coverage"));
  return fake;
};
async function ask(text: string) {
  type(box(), text);
  key("Enter", {}, box());
}
const saved = () => eventually(async () => (await listChats())[0]);
const report = (over: Partial<Report> = {}): Report => ({
  id: "old", title: "Berths over the years", question: "How did the berths change?", scope: { kind: "relevant" }, model: "maker/steady", vaultId: "fake", vaultLabel: "Fjord notes", state: "done",
  notes: [{ path: SYNC, hash: "h", status: "read", findings: [{ path: SYNC, claim: "It syncs", quote: "zebra crossing", line: 3 }] }],
  droppedQuotes: 0, markdown: `They grew: "zebra crossing" (${SYNC}:3).`, estimatedCost: 0, cost: 0.02, createdAt: 5, updatedAt: 5, ...over,
});

// ---- the plan -------------------------------------------------------------------

test("the question stays in the chat, and nothing is read or sent until Start", async () => {
  const { analysis, engine } = await openApp({ props: model() });
  await plan();
  expect(front().querySelector(".bubble-user")!.textContent).toBe(QUESTION);
  expect(front().querySelector(".question-mode")!.textContent).toBe("Thorough");
  const all = Number(fact("Notes"));
  expect(all).toBeGreaterThan(3);
  expect(title()).toBe(`${all} notes look relevant`);
  expect(fact("Size")).toMatch(/^about [\d,.k]+ tokens$/);
  expect(fact("Cost")).toMatch(/^(about \$|under)/);
  expect(card()!.textContent).toContain("Steady, made by Maker. OpenRouter picks the company that runs it.");

  await choose();
  expect(rows()).toHaveLength(all);
  const left = paths()[0];
  tick(left).click();
  await until(() => fact("Notes") === String(all - 1)); // the answer in the chat counts along
  expect(title()).toBe(`${all - 1} notes chosen`);
  expect($(".to-read-foot")!.textContent).toContain(`${all - 1} notes, `);
  expect(analysis.started).toHaveLength(0);
  expect(engine.named("readNote")).toHaveLength(0);
  expect(bodies).toHaveLength(0);

  await press("Start reading", $(".to-read")!);
  await until(() => $(".coverage"));
  expect($(".to-read")).toBeNull();
  expect(analysis.started).toHaveLength(1);
  expect(analysis.started[0].notes).toHaveLength(all - 1);
  expect(analysis.started[0].notes.map((n) => n.path)).not.toContain(left);
});

test("the list opens with one press, whether it was closed or another tab is in front", async () => {
  await openApp();
  await plan();
  await choose();
  await press("Close side panel");
  await until(() => !$(".to-read"));
  await choose();
  await press(/^Preview /, $(".to-read")!);
  await until(() => $(".preview"));
  await press("Choose notes", card());
  await until(() => !$(".panel-slot")!.hidden);
  await press("Choose notes", card()); // and one more closes it
  await until(() => !$(".to-read"));
});

test("weaker matches start out of sight and unticked, and can be added", async () => {
  const { analysis } = await openApp({ maybe: [SYNC] });
  await plan();
  await choose();
  const likely = paths().length;
  expect(paths()).not.toContain(SYNC);
  expect($<HTMLSelectElement>(".plan-tools select")!.value).toBe("match");
  await press("Show 1 weaker match");
  await until(() => rows().length === likely + 1);
  expect(fact("Notes")).toBe(String(likely));
  expect(tick(SYNC).checked).toBe(false);
  tick(SYNC).click();
  await until(() => fact("Notes") === String(likely + 1));
  await start();
  await until(() => $(".coverage"));
  expect(analysis.started[0].notes.map((n) => n.path)).toContain(SYNC);
});

test("when no note clearly fits, none is ticked, and the answer says why", async () => {
  await openApp({ maybe: Object.keys(FAKE_NOTES) });
  await plan();
  expect(title()).toBe("It isn’t clear which notes you mean");
  expect(control("Start reading")).toBeUndefined();
  await choose();
  expect($(".to-read")!.textContent).toContain("none were ticked for you");
  expect($$(".plan-list input").some((b) => (b as HTMLInputElement).checked)).toBe(false);
  expect(control("Start reading")).toBeUndefined(); // the one in the list can't be pressed
  tick(SYNC).click();
  await until(() => title() === "1 note chosen");
  expect(control("Start reading", card())).toBeTruthy();
});

test("all notes in the filter can be read instead of the relevant ones", async () => {
  const { analysis } = await openApp();
  await press(/^Notes \d/);
  await press(/^Work/, $(".sidebar")!);
  await plan("what was decided");
  await press("Choose notes", card());
  await press("All in the filter", await until(() => $(".to-read")));
  await until(() => title() === "3 notes in the filter");
  await start();
  await until(() => $(".coverage"));
  expect(analysis.started[0].scope).toMatchObject({ kind: "filters", filters: { folder: "Work" } });
});

test("an unknown price is said plainly instead of showing zero", async () => {
  await openApp({
    prepare: ({ workspace }) => {
      const { plan } = workspace.analysis;
      workspace.analysis.plan = async (...a): Promise<RunPlan> => ({ ...(await plan(...a)), model: "someone/new", estimatedCost: null });
    },
  });
  await plan();
  expect(fact("Cost")).toBe("price unknown");
  expect(card()!.textContent).toContain("there is no estimate in dollars");
  expect(card()!.textContent).not.toContain("$0.00");
});

test("the companies that run the model now are named, without promising that it stays that way", async () => {
  listCompanies({ "maker/steady": [["Parasail", "parasail"], ["DeepInfra", "deepinfra/fp32"]] });
  await openApp({ props: model() });
  await plan();
  await until(() => card()!.textContent!.includes("OpenRouter runs this model at DeepInfra or Parasail right now, and may use another company later."));
});

test("what was ticked is still there after another chat, and after the tab was closed", async () => {
  await openApp();
  await plan();
  await choose();
  const left = paths()[1];
  tick(left).click();
  await until(() => /chosen$/.test(title()));
  const chosen = title();
  await press("New chat", $(".sidebar")!);
  await until(() => front().querySelector(".starter"));
  await eventually(async () => thoroughIn((await getChat((await saved()).id))!.messages[1])?.off?.includes(left));
  await closeApp();

  const { analysis } = await openApp();
  await press(new RegExp(`^${QUESTION}`), $(".sidebar")!);
  await until(() => title() === chosen);
  expect(analysis.started).toHaveLength(0); // opening it doesn't start anything
  await start();
  await until(() => $(".coverage"));
  expect(analysis.started[0].notes.map((n) => n.path)).not.toContain(left);
});

test("the notes can't be found: the answer says why, and trying again works", async () => {
  let broken = true;
  await openApp({
    prepare: ({ workspace }) => {
      const { plan } = workspace.analysis;
      workspace.analysis.plan = async (...a) => {
        if (broken) throw new Error("The folder can’t be opened.");
        return plan(...a);
      };
    },
  });
  await plan();
  expect(card()!.textContent).toContain("The folder can’t be opened.");
  expect(control("Start reading")).toBeUndefined();
  broken = false;
  await press("Try again", card());
  await until(() => /look relevant$/.test(title()));
});

test("an answer from the best sections can be had instead, in place of the plan", async () => {
  const { analysis } = await openApp({ props: model() });
  await plan();
  await press("Answer quickly instead", card());
  await until(() => front().querySelector(".row-assistant .md")?.textContent?.includes("Four berths."));
  expect(front().querySelectorAll(".row-user")).toHaveLength(1);
  expect(card()).toBeUndefined();
  expect(analysis.started).toHaveLength(0);
  expect(JSON.stringify(bodies[0].messages)).toContain(QUESTION);
});

test("a plan further up waits, and one from another vault says so", async () => {
  const { analysis, workspace } = await openApp({ props: model() });
  await plan();
  await ask("And how many are there?");
  await until(() => front().querySelectorAll(".row-assistant .md").length === 1);
  await eventually(async () => (await saved()).messages.length === 4);
  const chat = await saved();
  await closeApp();

  const planned = vi.fn(workspace.analysis.plan);
  await openApp({ prepare: ({ workspace: w }) => void (w.analysis.plan = planned) });
  await press(new RegExp(`^${QUESTION}`), $(".sidebar")!);
  await until(() => title() === "Not started");
  expect(planned).not.toHaveBeenCalled();
  await press("Find the notes", card());
  await until(() => /look relevant$/.test(title()));
  await closeApp();

  // the same vault has another id in another browser, so only one that is known to be another vault is called that
  await openApp({ vaultId: "other" });
  await press(new RegExp(`^${chat.title}`), $(".sidebar")!);
  await until(() => title() === "Not started");
  await closeApp();

  await openApp({ vaultId: "other", otherVaults: ["fake"] });
  await press(new RegExp(`^${chat.title}`), $(".sidebar")!);
  await until(() => title() === "Asked about another vault");
  expect(analysis.started).toHaveLength(0);
});

test("a question asked in Thorough comes back as one when it is edited", async () => {
  await openApp();
  await plan();
  await press("Edit", front().querySelector(".row-user")!);
  await until(() => box().value === QUESTION);
  expect(front().querySelector(".composer-scope")).toBeTruthy();
  type(box(), "what is still open about offline sync");
  await press("Find the notes to read", front());
  await until(() => front().querySelector(".bubble-user")!.textContent === "what is still open about offline sync");
  expect(front().querySelectorAll(".row-user")).toHaveLength(1);
  expect(front().querySelectorAll(".thorough-answer")).toHaveLength(1);
});

// ---- the reading ------------------------------------------------------------------

test("a reading shows its progress, can be paused, and leaves the chat free for other questions", async () => {
  await openApp({ pace: 60, props: model() });
  await plan();
  await start();
  await until(() => /^[1-9]\d* of/.test(fact("Notes read") ?? ""));
  expect(card()!.querySelector("[role=progressbar]")!.getAttribute("aria-valuemax")).toBe(fact("Notes read")!.split(" of ")[1]);
  await ask("How many berths are there?");
  await until(() => front().querySelectorAll(".row-assistant .md").length > 0);
  // the model hears that there is no report yet, and gets no made-up answer
  expect(JSON.stringify(bodies[0].messages)).toContain("There is no report yet");
  await press("Pause", card());
  await until(() => $(".run-paused"));
  expect(control("Continue", card())).toBeTruthy();
});

test("a run that costs more than expected stops, explains itself and can go on", async () => {
  const { analysis } = await openApp({ overspend: true });
  await plan();
  await start();
  const run = await until(() => $(".run-over-budget"));
  expect(run.textContent).toContain("costing more than expected");
  expect(run.textContent).toMatch(/The estimate was .*, and it has cost/);
  await press("Continue anyway");
  const agree = await until(() => $(".agree"));
  expect(agree.textContent).toMatch(/\d+ notes? .*about [\d,]+ tokens, (about \$|under)/);
  expect(analysis.proceeded).toHaveLength(0);
  await press("Not now", agree);
  await until(() => !$(".agree"));
  expect(analysis.proceeded).toHaveLength(0);

  await press("Continue anyway");
  await press(/^Yes, read/, await until(() => $(".agree")));
  await until(() => analysis.proceeded.length === 1);
  expect(analysis.proceeded[0]).toMatchObject({ step: "resume", needsYes: true });
});

test("in another chat, a notice says when the report is ready and leads to it", async () => {
  await openApp({ pace: 40 });
  await plan();
  await start();
  await until(() => $(".run"));
  await press("New chat", $(".sidebar")!);
  await until(() => front().querySelector(".starter"));
  const notice = await until(() => $$(".notice").find((n) => n.textContent!.includes("is ready")));
  await press("Open the report", notice);
  await until(() => card()?.querySelector(".coverage"));
  await until(() => !$$(".notice").some((n) => n.textContent!.includes("is ready")));
});

test("deleting a chat pauses its reading and keeps the report", async () => {
  const { workspace } = await openApp({ pace: 80 });
  await plan();
  await start();
  await until(() => $(".run"));
  await eventually(async () => thoroughIn((await saved()).messages[1])?.report);
  await press(`Delete chat ${QUESTION}`);
  await press("Delete?");
  await until(() => front().querySelector(".starter"));
  await eventually(async () => (await workspace.analysis.list())[0].state === "paused");
  expect(await workspace.analysis.list()).toHaveLength(1);
});

test("a reading that was started on another device isn't started here again", async () => {
  const fake = await openApp({ prepare: ({ analysis }) => void analysis.put(report({ title: "From the laptop" })) });
  await plan();
  const chat = await saved();
  const [question, answer] = chat.messages;
  const theirs = { ...chat, editedAt: chat.updatedAt + 5, messages: [question, { ...answer, parts: [{ type: "data-thorough", data: { ...thoroughIn(answer)!, report: "old" } }] }] };
  await applyLocal(toRecord("chat", chat.id, JSON.parse(JSON.stringify(theirs)))!);
  fake.storage.incoming();
  await until(() => card()?.querySelector(".coverage"));
  expect(control("Start reading")).toBeUndefined();
});

// ---- the report --------------------------------------------------------------------

test("a finished report says what it covers, its sources are in the panel, and citations open the exact line", async () => {
  await finished({ failed: [SYNC] });
  const coverage = $(".coverage")!;
  expect(coverage.textContent).toContain("1 couldn’t be read");
  expect(coverage.textContent).toContain("Offline sync.md: The file couldn't be opened.");
  expect(coverage.textContent).toContain("2 quotes from the model were left out");

  const link = await until(() => $(".report-text .note-link"));
  const line = /, line (\d+)$/.exec(link.title)![1];
  link.click();
  await until(() => $(".preview-where")?.textContent === `Line ${line}`);
  await press(/^\d+ sources?$/, card());
  await until(() => $$(".source-card").length > 0);
  expect($(".sources")!.textContent).toContain("has something to say about this");
});

test("the next question goes to the model with the report as the answer, in plain Ask", async () => {
  await finished({ props: model() });
  expect(front().querySelector(".composer-scope")).toBeNull(); // back to Ask by itself
  await ask("Which of these came last?");
  await until(() => bodies.length === 1);
  const sent = bodies[0].messages.filter((m) => m.role !== "system").map((m) => [m.role, JSON.stringify(m.content)]);
  expect(sent.map(([role]) => role)).toEqual(["user", "assistant", "user"]);
  expect(sent[1][1]).toContain("Speed and simplicity come up again and again");
});

test("a report about a folder that is left out since isn't sent any more", async () => {
  await finished({ props: model() });
  leaveOut("fake", ["Projects"]);
  await ask("Which of these came last?");
  await until(() => bodies.length === 1);
  expect(JSON.stringify(bodies[0].messages)).not.toContain("Speed and simplicity");
});

test("Read wide gives the report the window with its quotes, and Back returns to the same button", async () => {
  await finished();
  const open = control("Read wide", card())!;
  open.focus();
  open.click();
  const wide = await until(() => $(".wide"));
  expect(document.activeElement?.textContent).toBe("Back to the chat");
  expect(wide.querySelector("h2")!.textContent).toBe(QUESTION);
  expect(box()).toBeTruthy(); // asking goes on from here
  await press(/^Quotes/, wide);
  await until(() => wide.querySelector(".finding"));
  await press(/^Notes/, wide);
  await until(() => wide.querySelector(".list-row"));
  await press("Back to the chat", wide);
  await until(() => !$(".wide"));
  await until(() => document.activeElement?.textContent === "Read wide");
});

test("a report from before opens as a chat, and a follow-up keeps the two together", async () => {
  await openApp({ props: model(), prepare: ({ analysis }) => void analysis.put(report()) });
  await press(/^Reports/);
  await press(/^Berths over the years/, $(".sidebar")!);
  await until(() => card()?.querySelector(".coverage"));
  expect(front().querySelector(".bubble-user")!.textContent).toBe("How did the berths change?");
  expect(await listChats()).toHaveLength(0); // looking at it doesn't make a chat
  await ask("And since?");
  await until(() => bodies.length === 1);
  expect(JSON.stringify(bodies[0].messages)).toContain("zebra crossing");
  const chat = await saved();
  expect(thoroughIn(chat.messages[1])?.report).toBe("old");
  await press("New chat", $(".sidebar")!);
  await until(() => front().querySelector(".starter"));
  await press(/^Reports/);
  await press(/^Berths over the years/, $(".sidebar")!);
  await until(() => front().querySelectorAll(".row-user").length === 2); // the chat with the follow-up
});

test("a deleted report leaves a sentence in its chat", async () => {
  const chat = { id: "c1", title: "Berths", model: "maker/steady", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1, messages: [
    { id: "q", role: "user", metadata: { thorough: true }, parts: [{ type: "text", text: "How did it go?" }] },
    { id: "a", role: "assistant", metadata: { vaultId: "fake" }, parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "gone" } }] },
  ] } as unknown as StoredChat;
  await putChat(chat);
  await openApp({ props: model() });
  await press(/^Berths/, $(".sidebar")!);
  await until(() => card()?.textContent?.includes("This report isn’t here."));
  await ask("And now?");
  await until(() => bodies.length === 1);
  expect(JSON.stringify(bodies[0].messages)).toContain("a report that isn't in this browser");
});

test("running a report again shows what it reads and costs before anything is sent", async () => {
  const { analysis } = await finished({
    prepare: ({ workspace }) => {
      const { preview } = workspace.analysis;
      workspace.analysis.preview = async (...a) => ({ ...(await preview(...a)), notes: 200, model: "nvidia/super:free", modelChanged: true, tokens: 160_000, estimatedCost: 0.034 });
    },
  });
  await press("Run again");
  const agree = await until(() => $(".agree"));
  expect(agree.textContent).toContain("200 notes");
  expect(agree.textContent).toContain("160,000 tokens");
  expect(agree.textContent).toContain("about $0.03");
  expect(agree.textContent).toContain("Steady can’t be used any more");
  expect(agree.textContent).toContain("Super, made by NVIDIA");
  expect(analysis.proceeded).toHaveLength(0);
  await press("Yes, read 200 notes", agree);
  await until(() => analysis.proceeded.length === 1);
  expect(analysis.proceeded[0]).toMatchObject({ step: "rerun", model: "nvidia/super:free", notes: 200 });
});

test("nothing is asked when it was all agreed to, and a refusal is explained", async () => {
  const { analysis, workspace } = await finished({ failed: [SYNC] });
  await press("Read it again");
  await until(() => analysis.proceeded.length === 1);
  expect(analysis.proceeded[0]).toMatchObject({ step: "retry", notes: 1 });
  await until(() => $(".coverage"));

  workspace.analysis.proceed = async () => {
    throw new Error("There is more to read than you agreed to.");
  };
  await press("Read it again");
  expect((await until(() => card()!.querySelector(".set-result.bad"))).textContent).toContain("more to read");
});

test("running an unchanged report again says so, instead of seeming to do nothing", async () => {
  const { workspace, engine } = await finished();
  const { preview } = workspace.analysis;
  workspace.analysis.preview = async (...a) => ({ ...(await preview(...a)), notes: 0, tokens: 0, estimatedCost: 0, needsYes: false });
  workspace.analysis.proceed = async () => {};
  const synced = engine.named("sync").length;
  await press("Run again");
  await until(() => card()!.querySelector(".set-result.ok")?.textContent?.includes("nothing to read again"));
  // a note edited a moment ago is picked up before the preview
  expect(engine.named("sync").length).toBeGreaterThan(synced);
});

test("notes that couldn't be opened are named before the run and in the report", async () => {
  await openApp({ unsure: ["Work/Pricing.md"] });
  await plan();
  const before = card()!.querySelector(".unsure")!;
  expect(before.textContent).toContain("1 note couldn’t be opened, so it isn’t known whether it belongs here");
  expect(before.textContent).toContain("Work/Pricing.md");
  await start();
  const coverage = await until(() => $(".coverage"));
  expect(coverage.className).toContain("partial");
  expect(coverage.textContent).toContain("Work/Pricing.md");
});

test("a folder that couldn't be checked, and notes left out since, are said in the plan and the report", async () => {
  const unchecked = "Your folder couldn’t be checked just now, so newer notes may be missing.";
  await openApp({ unchecked, leftOut: 2 });
  await plan();
  expect(card()!.querySelector(".unsure")!.textContent).toBe(unchecked);
  await start();
  const coverage = await until(() => $(".coverage"));
  expect(coverage.className).toContain("partial");
  expect(coverage.textContent).toContain(unchecked);
  expect(coverage.textContent).toContain("2 notes were taken out, because you have left their folder out since.");
  await press(/^Reports/);
  expect((await until(() => $(".sidebar .state"))).textContent).not.toBe("Done");
});
