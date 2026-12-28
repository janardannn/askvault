// @vitest-environment jsdom
/** What can be seen of Thorough: the list of notes, where the chat is scrolled to, notices, and where the focus goes. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Report } from "@/lib/analysis/types";
import { leaveOut } from "@/lib/settings";
import { sse, stubBrowser, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, eventually, key, MODELS, openApp, press, resetApp, type } from "./ui-app";
import { answers, box, card, choose, front, listed, newChat, openOld, plan, QUESTION, questions, report, saved, say, steady, SYNC, tick, title, wait } from "./thorough-kit";

let reply: () => Response | Promise<Response>;
beforeEach(async () => {
  stubBrowser();
  await resetApp();
  reply = () => sse("Four berths.");
  stubOpenRouter(MODELS, () => reply());
});
afterEach(async () => {
  await closeApp();
  delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  vi.restoreAllMocks();
});

const narrow = () => void (window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never);
const spoken = () => $$(".visually-hidden[role=status]").map((x) => x.textContent).join("|");

// ---- the list of notes -------------------------------------------------------

test("a weaker match that was ticked is in the list when it is opened again", async () => {
  await openApp({ ...steady, maybe: [SYNC] });
  await plan();
  await choose();
  await press(/^Show 1 weaker/);
  tick(SYNC).click();
  await until(() => /chosen$/.test(title()));
  await press("Close side panel");
  await until(() => !$(".to-read"));
  const button = control("Choose notes", card())!;
  button.focus();
  await choose();
  expect(listed()).toContain(SYNC);
  expect($(".plan-head label")!.textContent).toBe(`${listed().length} of ${listed().length} chosen`);
  expect($(".to-read-foot strong")!.textContent).toContain(`${listed().length} notes`);
  expect(document.activeElement).toBe(button); // nobody asked for the list to take it
});

test("the filter is still there after a look at the linked notes", async () => {
  await openApp(steady);
  await press("Thorough", front());
  type(box(), "@Projects");
  await wait(150);
  key("Enter", {}, box());
  await wait(50);
  type(box(), `${box().value}what was decided`);
  await press("Find the notes to read", front());
  await until(title);
  await choose();
  await press("Look relevant", $(".to-read")!);
  await wait(100);
  const everywhere = title();
  await press("Filter", $(".to-read")!);
  await press(/^Work/, await until(() => $(".to-read .picker-list")));
  await wait(100);
  const before = title();
  expect(before).toMatch(/relevant$/);
  expect(before).not.toBe(everywhere);
  await press("Linked", $(".to-read")!);
  await until(() => /linked$/.test(title()));
  await press("Look relevant", $(".to-read")!);
  await wait(100);
  expect($(".to-read .chips")!.textContent).toContain("Work");
  expect(title()).toBe(before);
});

test("a start that fails from the list on a phone says why right there", async () => {
  narrow();
  await openApp({ ...steady, prepare: ({ workspace }) => void (workspace.analysis.start = async () => Promise.reject(new Error("This browser is out of storage space."))) });
  await plan();
  await choose();
  await press("Start reading", $(".drawer")!);
  await until(() => $(".drawer .to-read-foot [role=alert]"));
  expect($(".drawer .to-read-foot")!.textContent).toContain("out of storage space");
});

test("a folder that is left out makes a new plan", async () => {
  const { workspace } = await openApp(steady);
  const planned = vi.spyOn(workspace.analysis, "plan");
  await plan();
  leaveOut("fake", ["Private"]);
  await until(() => planned.mock.calls.length === 2);
});

// ---- where the chat is scrolled to -------------------------------------------

test("going back to a chat shows its latest answer, not a report that was opened some time ago", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report()) });
  await openOld();
  await say("And since?");
  await until(() => answers() === 1);
  await saved();
  await newChat();
  await wait(600);
  await press(/^Chats/);
  await press(/^How did the berths/, $(".sidebar")!);
  await until(() => questions().length === 2);
  await wait(50);
  expect([...front().querySelectorAll(".msg-body")].map((b) => b.classList.contains("selected"))).toEqual([false, true]);
});

// ---- notices -----------------------------------------------------------------

const notice = () => [...front().querySelectorAll<HTMLElement>(".notice")].find((n) => /ready|stopped/.test(n.textContent!));

test("two readings that end while away are both told about, the oldest first", async () => {
  const { workspace } = await openApp({ ...steady, pace: 20 });
  await plan();
  await press("Start reading", card());
  await until(() => $(".run"));
  await newChat();
  await plan("what was decided");
  await press("Start reading", card());
  await until(() => front().querySelector(".run"));
  await newChat();
  // it has fewer notes to read
  expect((await until(notice)).textContent).toContain("“what was decided” is ready");
  await eventually(async () => (await workspace.analysis.list()).every((r) => r.state === "done"));
  await wait(20);
  expect(notice()!.textContent).toContain("“what was decided” is ready");
  await press("Later", notice()!);
  expect((await until(notice)).textContent).toContain(QUESTION);
  await press("Open the report", notice()!);
  await until(() => questions()[0] === QUESTION);
  expect(notice()).toBeUndefined();
});

test("a reading that ends out of sight in the chat in front is told about there", async () => {
  const cards: { el: Element; tell: (inView: boolean) => void }[] = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private told: (e: { isIntersecting: boolean }[]) => void) {}
    observe = (el: Element) => void cards.push({ el, tell: (isIntersecting) => this.told([{ isIntersecting }]) });
    disconnect() {}
  });
  const { analysis } = await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ state: "running", markdown: "" })) });
  await openOld();
  await say("And since?");
  await until(() => answers() === 1);
  cards.at(-1)!.tell(false);
  analysis.put(report({ state: "paused", markdown: "", error: "Your OpenRouter credit has run out." }));
  const shown = await until(notice);
  expect(shown.textContent).toContain("Your OpenRouter credit has run out.");
  await press("Show it", shown);
  await until(() => !notice());

  // while it is in view, the card says it all
  cards.at(-1)!.tell(true);
  analysis.put(report({ state: "running", markdown: "" }));
  await wait(20);
  analysis.put(report());
  await until(() => card().querySelector(".coverage"));
  expect(notice()).toBeUndefined();
});

test("the notice stays until the card was on screen, also when its chat is opened by hand", async () => {
  // as in Chrome, it tells a frame later. And here the card is always out of sight
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private told: (e: { isIntersecting: boolean }[]) => void) {}
    observe = () => void setTimeout(() => this.told([{ isIntersecting: false }]), 16);
    disconnect() {}
  });
  const { analysis } = await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ state: "running", markdown: "" })) });
  await openOld();
  await say("And since?");
  await until(() => answers() === 1);
  await saved();
  await newChat();
  await wait(600);
  analysis.put(report({ state: "paused", markdown: "", error: "Your OpenRouter credit has run out." }));
  await until(notice);
  await press(/^Chats/);
  await press(/^How did the berths/, $(".sidebar")!);
  await until(() => questions().length === 2);
  await wait(100);
  expect(notice()?.textContent).toContain("Your OpenRouter credit has run out.");
});

// ---- the report --------------------------------------------------------------

const stopped: Partial<Report> = {
  state: "paused", markdown: "",
  notes: [{ path: SYNC, hash: "", status: "failed", error: "The file couldn't be opened.", findings: [] }, { path: "Work/Onboarding.md", hash: "", status: "waiting", findings: [] }],
};

test("a reading that stopped names the notes that couldn't be read, and why", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report(stopped)) });
  await openOld();
  expect(card().querySelector(".failed-notes")!.textContent).toBe(`Which note couldn’t be read${SYNC}: The file couldn't be opened.`);
});

test("what came of Run again stands next to the button, under a long report", async () => {
  await openApp({ ...steady, prepare: ({ workspace, analysis }) => {
    analysis.put(report());
    workspace.analysis.preview = async () => Promise.reject(new Error("The folder can't be opened."));
  } });
  await openOld();
  await press("Run again", card());
  const said = await until(() => card().querySelector(".set-result"));
  expect(said.nextElementSibling).toBe(card().querySelector(".msg-foot"));
  expect(said.textContent).toBe("The folder can't be opened.");
});

test("the wide view has the title on top, and the whole question small under it", async () => {
  const question = `How did the berths change? ${"Look at every season. ".repeat(60)}`;
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ question })) });
  await openOld();
  await press("Read wide", card());
  expect($(".wide h2")!.textContent).toBe("Berths over the years");
  expect($(".wide-question")!.textContent).toBe(question);
});

test("a question sent in another chat leaves the wide report in front alone", async () => {
  let go = () => {};
  const gate = new Promise<void>((r) => (go = r));
  await openApp({ ...steady, prepare: ({ workspace, analysis }) => {
    analysis.put(report());
    const { readNote } = workspace.engine;
    workspace.engine.readNote = async (...a) => (await gate, readNote(...a));
  } });
  const sent = vi.fn(() => sse("Done."));
  reply = sent;
  type(box(), "sum up [[Offline sync]]");
  await wait(100);
  await press("Send", front());
  await until(() => $(".composer-hint.on"));
  await openOld();
  await press("Read wide", card());
  go();
  await until(() => sent.mock.calls.length);
  await wait(50);
  expect($(".wide")).toBeTruthy();
});

test("a note, and the notes being chosen, stay beside the chat when something else is asked", async () => {
  await openApp(steady);
  await plan();
  await choose();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  expect($(".to-read")).toBeTruthy();
  await press(/^Preview /, $(".to-read")!);
  await until(() => $(".preview"));
  await say("And now?");
  await until(() => answers() === 2);
  expect($(".preview")).toBeTruthy();
});

// ---- the focus, and what is said aloud ---------------------------------------

test("the message box keeps the focus after a question asked in the wide view", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report()) });
  await openOld();
  await press("Read wide", card());
  box().focus();
  await say("Which came last?");
  await until(() => answers() === 1);
  await wait(50);
  expect(document.activeElement).toBe(box());
});

test("the focus stays in the answer when the button that was pressed goes away", async () => {
  await openApp({ ...steady, pace: 40, prepare: ({ analysis }) => void analysis.put(report({ ...stopped, vaultId: "fake" })) });
  await openOld();
  const go = control("Continue", card())!;
  go.focus();
  go.click();
  await until(() => !control("Continue", card()));
  await wait(20);
  expect(card().contains(document.activeElement)).toBe(true);

  await newChat();
  await plan();
  await say("How many?");
  await until(() => answers() === 1);
  await newChat();
  await wait(600);
  await press(/^Chats/);
  await press(new RegExp(`^${QUESTION}`), $(".sidebar")!);
  const find = await until(() => control("Find the notes", card()));
  find.focus();
  find.click();
  await until(() => /relevant$/.test(title()));
  expect(document.activeElement).toBe(card());
});

test("cancelling the edit of a thorough question goes back to Ask", async () => {
  await openApp(steady);
  await plan();
  await press("Edit", front().querySelector(".row-user")!);
  await until(() => box().value === QUESTION);
  expect(front().querySelector(".composer.thorough")).toBeTruthy();
  await press("Cancel", front());
  expect(front().querySelector(".composer.thorough")).toBeNull();
});

test("when no note fits, that is what is said aloud, and not a price", async () => {
  await openApp(steady);
  await plan("zzzz qqqq xxxx");
  await until(() => spoken().includes("No note seems to be about this"));
  expect(spoken()).not.toContain("0 notes");
});
