// @vitest-environment jsdom
/** Where the chat is scrolled to while plans and reports come and go in it. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Report } from "@/lib/analysis/types";
import { getChat, putChat, setThorough } from "@/lib/chats";
import { sse, stubOpenRouter, until } from "./helpers";
import { answers, box, card, front, newChat, openOld, plan, questions, report, saved, say, steady, wait } from "./thorough-kit";
import { $, closeApp, key, MODELS, openApp, press, resetApp, toolCall } from "./ui-app";

beforeEach(async () => {
  await resetApp();
  stubOpenRouter(MODELS, () => sse("Four berths."));
});
afterEach(async () => {
  await closeApp();
  vi.restoreAllMocks();
});

const VIEW = 600;
/** Gives the chat a size, and every message a height. jsdom has neither. `held` is how far Chrome scrolls by itself, to keep the words in view in place. */
function measured(heightOf: (el: HTMLElement) => number, view = { height: VIEW }, held = () => 0) {
  const stream = front().querySelector<HTMLElement>(".stream")!;
  const turns = () => [...stream.querySelectorAll<HTMLElement>("[data-message]")];
  const total = () => turns().reduce((sum, el) => sum + heightOf(el), 0);
  let own = 0;
  const now = () => own + held();
  Object.defineProperty(stream, "clientHeight", { get: () => view.height });
  Object.defineProperty(stream, "scrollHeight", { get: () => Math.max(view.height, total()) });
  Object.defineProperty(stream, "scrollTop", { get: now, set: (to: number) => (own = Math.max(0, Math.min(to, total() - view.height)) - held()) });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const all = turns();
    const i = all.indexOf(this);
    const top = i < 0 ? 0 : all.slice(0, i).reduce((sum, el) => sum + heightOf(el), 0) - now();
    const height = i < 0 ? view.height : heightOf(this);
    return { top, height, bottom: top + height } as DOMRect;
  });
  /** What a person does. */
  const scroll = (to: number) => {
    stream.scrollTop = to;
    stream.dispatchEvent(new Event("scroll"));
  };
  const turnOf = (el: Element | null) => el!.closest("[data-message]")!.getBoundingClientRect();
  return { stream, scroll, turnOf };
}
/** About what they are in Chrome. */
const usual = (el: HTMLElement) =>
  !el.querySelector(".msg-body") ? 100 : el.querySelector(".coverage") ? 7600 : !el.querySelector(".thorough-answer") ? 320 : el.querySelector(".loading") ? 80 : 210;

/** jsdom never tells that something grew. This looks all the time. */
function growing() {
  const watch = { paused: false };
  vi.stubGlobal("ResizeObserver", class {
    timer?: ReturnType<typeof setInterval>;
    seen = new Map<Element, number>();
    constructor(private tell: (all: { target: Element }[]) => void) {}
    observe(el: Element) {
      this.seen.set(el, -1);
      this.timer ??= setInterval(() => {
        if (watch.paused) return;
        const changed = [...this.seen].filter(([e, was]) => was !== (e.classList.contains("stream") ? e.clientHeight : e.parentElement!.scrollHeight));
        for (const [e] of changed) this.seen.set(e, e.classList.contains("stream") ? e.clientHeight : e.parentElement!.scrollHeight);
        if (changed.length) this.tell(changed.map(([target]) => ({ target })));
      }, 5);
    }
    unobserve() {}
    disconnect() { clearInterval(this.timer); }
  });
  return watch;
}
const reading = (over: Partial<Report> = {}) => report({ state: "running", markdown: "", ...over });
const withReport = (r: Report) => openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(r) });
const latest = () => [...front().querySelectorAll(".msg-body:not(.thorough-answer) .md")].at(-1)!;

async function threeAnswers() {
  await openApp(steady);
  for (let i = 1; i <= 3; i++) {
    await say(`Question ${i}`);
    await until(() => answers() === i);
  }
}

// ---- what is waited for ------------------------------------------------------

test("a plan in a longer chat comes into view with its buttons, and then its report from the start", async () => {
  growing();
  await threeAnswers();
  const { turnOf } = measured(usual);
  await plan();
  await wait(50);
  expect(card().querySelector(".plan-actions")).toBeTruthy();
  expect(turnOf(card()).bottom).toBeLessThanOrEqual(VIEW);
  await press("Start reading", card());
  await until(() => card().querySelector(".coverage"));
  await wait(50);
  expect(turnOf(card()).top).toBeGreaterThanOrEqual(0);
  expect(turnOf(card()).top).toBeLessThan(VIEW / 2);
});

test("an answer is still followed after the side panel closed, which makes the whole chat shorter", async () => {
  await threeAnswers();
  const { response, write, end } = writing();
  stubOpenRouter(MODELS, () => response);
  await say("Question 4");
  write("Word. ");
  await until(() => answers() === 4);
  let wide = 1;
  const { stream, scroll } = measured((el) => usual(el) * wide);
  scroll(20000);
  wide = 0.8;
  scroll(stream.scrollHeight - VIEW - 40); // Chrome does this, to keep the words in view in place
  write("More. ");
  await until(() => latest().textContent!.includes("More."));
  expect(stream.scrollTop).toBe(stream.scrollHeight - VIEW);
  end();
});

test("a second plan comes into view as well, although its card is as high as the first one", async () => {
  const watch = growing();
  await threeAnswers();
  const { turnOf } = measured(usual);
  await plan();
  await wait(50);
  watch.paused = true; // Chrome tells once a frame, and the plan was made within one
  await plan("every decision about the ferry");
  watch.paused = false;
  await wait(50);
  expect(turnOf(card()).bottom).toBeLessThanOrEqual(VIEW);
});

test("in a window too low for all of it, the buttons of a plan are still in view, and the start of its report", async () => {
  growing();
  await threeAnswers();
  const { turnOf } = measured(usual, { height: 250 });
  await plan();
  await wait(50);
  expect(turnOf(card()).bottom).toBeLessThanOrEqual(250);
  await press("Start reading", card());
  await until(() => card().querySelector(".coverage"));
  await wait(50);
  expect(turnOf(card()).top).toBeGreaterThanOrEqual(0);
  expect(turnOf(card()).top).toBeLessThan(125);
});

test("someone who watches the reading sees the start of its report", async () => {
  const { analysis } = await withReport(reading());
  await openOld();
  const { stream } = measured(usual);
  analysis.put(report());
  await until(() => card().querySelector(".coverage"));
  await wait(20);
  expect(stream.scrollTop).toBe(0);
});

test("someone at the end of the chat stays at the end", async () => {
  const { analysis } = await withReport(reading());
  await openOld();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  const { stream, scroll } = measured(usual);
  scroll(5000);
  analysis.put(report());
  await until(() => card().querySelector(".coverage"));
  await wait(20);
  expect(stream.scrollTop).toBe(100 + 7600 + 100 + 320 - VIEW);
});

test("the end of an answer stays in view when a notice takes room from the chat", async () => {
  growing();
  await threeAnswers();
  const view = { height: VIEW };
  const { stream, scroll, turnOf } = measured(usual, view);
  scroll(5000);
  view.height = 500;
  await wait(30);
  expect(turnOf(latest()).bottom).toBe(500);
  // but not under someone who reads further up
  scroll(100);
  view.height = 400;
  await wait(30);
  expect(stream.scrollTop).toBe(100);
});

test("the buttons of a plan that was scrolled to stay in view while notes are ticked, and then its reading begins at the top", async () => {
  growing();
  await openApp({ ...steady, pace: 1500 });
  for (let i = 1; i <= 3; i++) {
    await say(`Question ${i}`);
    await until(() => answers() === i);
  }
  const { scroll, turnOf } = measured((el) => (el.querySelector(".plan-actions") ? 490 : el.querySelector(".run") ? 410 : usual(el)), { height: 352 });
  await plan();
  await press("Choose notes", card());
  await until(() => $(".to-read .plan-list li"));
  await wait(50);
  scroll(20000); // down to the buttons
  await wait(30);
  expect(turnOf(card()).bottom).toBe(352);
  $<HTMLInputElement>(".plan-list input")!.click();
  await wait(50);
  expect(turnOf(card()).bottom).toBe(352);
  await press("Start reading", card());
  await until(() => card().querySelector(".run-running"));
  await wait(50);
  expect(turnOf(card()).top).toBe(16);
});

/** An answer that is written while the test goes on. */
function writing() {
  let to!: ReadableStreamDefaultController;
  const response = new Response(new ReadableStream({ start: (c) => void (to = c) }), { headers: { "content-type": "text/event-stream" } });
  const say = (choice: object) => to.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta: {}, ...choice }] })}\n\n`));
  return { response, write: (content: string) => say({ delta: { role: "assistant", content } }), end: () => (say({ finish_reason: "stop" }), to.close()) };
}

test("scrolling up a little is enough to read on while the rest of an answer is written", async () => {
  await threeAnswers();
  const { response, write, end } = writing();
  stubOpenRouter(MODELS, () => response);
  await say("Question 4");
  write("Word. ");
  await until(() => answers() === 4);
  const { stream, scroll } = measured((el) => usual(el) + 10 * (el.textContent!.split("Word.").length - 1));
  const add = async () => {
    const n = latest().textContent!.length;
    write("Word. ");
    await until(() => latest().textContent!.length > n);
  };
  await add();
  const atEnd = () => stream.scrollHeight - VIEW - stream.scrollTop;
  expect(atEnd()).toBe(0);
  await add();
  expect(atEnd()).toBe(0); // it is followed
  scroll(stream.scrollTop - 12); // how a calm swipe begins
  const at = stream.scrollTop;
  await add();
  await add();
  expect(stream.scrollTop).toBe(at);
  scroll(20000);
  await add();
  expect(atEnd()).toBe(0); // and again from its end on
  end();
});

// ---- what is being read ------------------------------------------------------

/** Three answers with a step in the last one, and the chat at its end. Then its steps are opened. */
async function openedSteps(then = async () => {}) {
  growing();
  let n = 0;
  stubOpenRouter(MODELS, (body) => (++n === 3 ? toolCall("search_notes", { query: "berth" }) : sse("Four berths.")));
  await threeAnswers();
  await until(() => front().querySelector(".steps-head"));
  await then();
  const view = { height: VIEW };
  const got = measured((el) => usual(el) + (el.querySelector(".steps.open") ? 900 : 0), view);
  got.scroll(20000);
  await wait(30);
  const before = got.turnOf(front().querySelector(".steps")).top;
  front().querySelector<HTMLElement>(".steps-head")!.click();
  await wait(50);
  return { ...got, view, before, now: () => got.turnOf(front().querySelector(".steps")).top };
}

test("the steps of the last answer stay in view when the side panel opens, a notice comes or the box gets a second line", async () => {
  const { view, before, now } = await openedSteps();
  expect(now()).toBe(before);
  view.height = VIEW - 18;
  await wait(50);
  expect(now()).toBe(before);
});

test("steps that are opened above a plan stay in view", async () => {
  const { before, now } = await openedSteps(() => plan());
  expect(now()).toBe(before);
});

test("reading the end of a report isn't interrupted when the notes are checked or a filter is set", async () => {
  const { engine } = await openApp(steady);
  await plan();
  await press("Start reading", card());
  await until(() => $(".coverage"));
  const { stream, scroll } = measured(usual);
  scroll(7100); // the very end
  engine.setStatus({ state: "indexing", done: 0, total: 1 });
  await wait(30);
  engine.setStatus({ state: "idle" });
  await wait(30);
  expect(stream.scrollTop).toBe(7100);
});

test("someone who scrolled down through a report that landed meanwhile isn't led back to its start", async () => {
  growing();
  const { analysis } = await withReport(reading());
  await openOld();
  const view = { height: 150 };
  const { stream, scroll } = measured(usual, view);
  scroll(100);
  scroll(0); // at the question, and the end of the card is out of view
  analysis.put(report());
  await until(() => card().querySelector(".coverage"));
  await wait(30);
  for (let y = 1000; y < 9000; y += 1000) scroll(y);
  const end = stream.scrollTop;
  expect(end).toBe(100 + 7600 - 150);
  view.height = 132; // a second line in the box
  await wait(50);
  expect(stream.scrollTop).toBe(end);
});

test("an answer that is being read stays where it is when the report lands above it", async () => {
  const { analysis } = await withReport(reading());
  await openOld();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await say("And who pays for them?");
  await until(() => answers() === 2);
  const { scroll, turnOf } = measured(usual); // 1150 in all
  scroll(550);
  scroll(200); // the card is still partly in view, and the end is further down
  const before = turnOf(latest()).top;
  analysis.put(report());
  await until(() => card().querySelector(".coverage"));
  await wait(20);
  expect(turnOf(latest()).top).toBe(before);
});

test.each(["was read again", "was deleted"])("an answer that is being read stays where it is when the report above it %s", async (what) => {
  const { analysis } = await withReport(report());
  await openOld();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await say("And who pays for them?");
  await until(() => answers() === 2);
  await wait(100);
  if (what === "was read again") {
    analysis.put(report({ state: "running" }));
    await until(() => card().querySelector(".run-running"));
  }
  const { scroll, turnOf } = measured((el) => (!el.querySelector(".report-text") ? usual(el) : el.textContent!.includes("a lot") ? 8600 : 7600));
  scroll(20000);
  scroll(100 + 7600 - 60); // the last lines of the report, and under it what was asked since
  const before = turnOf(latest()).top;
  if (what === "was read again") {
    analysis.put(report({ markdown: "They grew a lot.", updatedAt: 9 }));
    await until(() => card().textContent!.includes("a lot"));
  } else {
    await press(/^Reports/, $(".sidebar")!);
    await press("Delete report Berths over the years");
    await press("Delete?");
    await until(() => !card().querySelector(".coverage"));
  }
  await wait(50);
  expect(turnOf(latest()).top).toBe(before);
});

test("inside a report that is read again the place is left to Chrome, which goes by the words in view", async () => {
  const { analysis } = await withReport(report());
  await openOld();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await wait(50);
  const grown = () => (card().querySelector(".run-running") ? 160 : 0); // its progress, above the text
  const { stream, scroll } = measured((el) => (el.querySelector(".report-text") ? 7600 + grown() : usual(el)), undefined, grown);
  scroll(20000);
  scroll(3000);
  analysis.put(report({ state: "running" }));
  await until(() => card().querySelector(".run-running"));
  await wait(20);
  expect(stream.scrollTop).toBe(3160);
  analysis.put(report({ updatedAt: 9 }));
  await until(() => !card().querySelector(".run-running"));
  await wait(20);
  expect(stream.scrollTop).toBe(3000);
});

test("a report that is deleted while it is read leaves its question's answer in view", async () => {
  await withReport(report());
  await openOld();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await wait(50);
  const { scroll, turnOf } = measured((el) => (el.querySelector(".msg-body:not(.thorough-answer)") ? 2000 : usual(el)));
  scroll(20000);
  scroll(3000);
  await press(/^Reports/, $(".sidebar")!);
  await press("Delete report Berths over the years");
  await press("Delete?");
  await until(() => !card().querySelector(".coverage"));
  await wait(50);
  expect(turnOf(card()).top).toBe(16);
});

test("what is being read near the end stays where it is when a report above it stops and its notice goes", async () => {
  growing();
  const { analysis } = await withReport(reading());
  await openOld();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await say("And who pays for them?");
  await until(() => answers() === 2);
  const view = { height: 260 };
  const { stream, scroll, turnOf } = measured((el) => usual(el) + (el.querySelector(".run-paused") ? 190 : 0), view);
  scroll(20000);
  scroll(stream.scrollTop - 240);
  const before = turnOf(latest()).top;
  analysis.put(reading({ state: "paused", updatedAt: 9 }));
  await until(() => card().querySelector(".run-paused"));
  stream.dispatchEvent(new Event("scroll")); // Chrome tells of it a moment later
  view.height = 470;
  stream.dispatchEvent(new Event("scroll"));
  await wait(50);
  expect(turnOf(latest()).top).toBe(before);
});

test("a plan that is being looked at stays where it is when an earlier report lands above it", async () => {
  growing();
  const { analysis } = await withReport(reading());
  await openOld();
  await plan();
  const { scroll, turnOf } = measured(usual);
  scroll(14); // the end: both cards are in view
  await wait(30);
  const before = turnOf(card()).top;
  expect(before).toBeLessThan(VIEW);
  analysis.put(report());
  await until(() => front().querySelector(".coverage"));
  await wait(50);
  expect(turnOf(card()).top).toBe(before);
});

test("Back from the wide view leads to the report that was read, also when one above it got ready meanwhile", async () => {
  const { analysis } = await withReport(reading());
  await openOld();
  await plan();
  await press("Start reading", card());
  await until(() => card().querySelector(".coverage"));
  const { scroll, turnOf } = measured(usual);
  scroll(6000);
  scroll(3000); // somewhere in the second report
  const before = turnOf(card()).top;
  await press("Read wide", card());
  await until(() => $(".wide"));
  analysis.put(report());
  await wait(30);
  await press("Back to the chat");
  await wait(50);
  expect(turnOf(card()).top).toBe(before);
});

test("a reading from another tab is taken in without moving the chat or the caret", async () => {
  const { analysis } = await openApp(steady);
  await plan();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  const chat = await saved();
  await wait(50);
  const { stream, scroll } = measured(usual, { height: 300 });
  scroll(5000);
  scroll(150);
  const caret = box();
  caret.focus();
  analysis.put(reading({ id: "theirs" }));
  await setThorough(chat.id, chat.messages[1].id, { scope: { kind: "relevant" }, report: "theirs" });
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => front().querySelector(".run"));
  await wait(50);
  expect(stream.isConnected).toBe(true);
  expect(stream.scrollTop).toBe(150);
  expect(document.activeElement).toBe(caret);
});

// ---- a report that was opened ------------------------------------------------

const more = [
  { id: "n1", role: "user", parts: [{ type: "text", text: "From my phone" }] },
  { id: "n2", role: "assistant", parts: [{ type: "text", text: "The newest answer" }] },
];
/** Another device went on in this chat, and it was copied here. */
async function fromElsewhere(id: string, storage: { incoming: () => void }) {
  const now = (await getChat(id))!;
  await putChat({ ...now, messages: [...now.messages, ...more] as never, updatedAt: Date.now() + 1000 });
  storage.incoming();
  await until(() => questions().includes("From my phone"));
  await wait(50);
}

test("a newer version of the chat doesn't lead back to a report that was opened before", async () => {
  const { storage } = await withReport(report());
  await openOld();
  await say("And since?");
  await until(() => answers() === 1);
  const { id } = await saved();
  await wait(50);
  await fromElsewhere(id, storage);
  // the newest answer is the one whose sources are shown, and where the chat is
  expect([...front().querySelectorAll(".msg-body")].map((b) => b.classList.contains("selected"))).toEqual([false, false, true]);
});

test("typing under the wide view goes on when a newer version of the chat comes in", async () => {
  const { storage } = await withReport(report());
  await openOld();
  await say("And since?");
  await until(() => answers() === 1);
  const { id } = await saved();
  await wait(50);
  await press("Read wide", card());
  await until(() => $(".wide"));
  expect(document.activeElement).toBe($(".wide button"));
  box().focus();
  await fromElsewhere(id, storage);
  expect($(".wide")).toBeTruthy();
  expect(document.activeElement).toBe(box());
  await press("Back to the chat");
  await press("Read wide", card());
  await until(() => $(".wide"));
  expect(document.activeElement).toBe($(".wide button"));
});

test("a menu keeps the caret when a newer version of the chat comes in", async () => {
  const { storage } = await openApp(steady);
  await say("How many berths are there?");
  await until(() => answers() === 1);
  const { id } = await saved();
  await wait(50);
  key("k", { metaKey: true });
  const search = await until(() => $("[role=dialog] input"));
  expect(document.activeElement).toBe(search);
  await fromElsewhere(id, storage);
  expect(document.activeElement).toBe(search);
});

test("a report opened from its notice can be read on with the keys", async () => {
  let tell = (_: boolean) => {};
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private told: (e: { isIntersecting: boolean }[]) => void) {}
    observe() {
      tell = (isIntersecting) => this.told([{ isIntersecting }]);
      tell(false);
    }
    disconnect() {}
  });
  const { analysis } = await withReport(reading());
  await openOld();
  await say("And since?");
  await until(() => answers() === 1);
  analysis.put(report());
  const open = await until(() => [...front().querySelectorAll<HTMLElement>(".notice button")].find((b) => b.textContent === "Open the report"));
  open.focus();
  open.click();
  await until(() => !open.isConnected);
  await wait(20);
  expect(document.activeElement).toBe(card());
});

test("a chat that is opened from the list is at its newest answer, with the caret in the box", async () => {
  await openApp(steady);
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await saved();
  await newChat();
  await wait(600);
  await press(/^How many berths/, $(".sidebar .side-scroll")!);
  await until(() => questions().length === 1);
  await until(() => document.activeElement === box());
});
