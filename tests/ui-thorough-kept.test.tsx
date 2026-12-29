// @vitest-environment jsdom
/** Thorough in the chat never loses what was said, and never pays twice for one question. */
import { afterEach, beforeEach, expect, test } from "vitest";
import { deleteChat, getChat, listChats, putChat, saveTurn, setThorough, type StoredChat } from "@/lib/chats";
import { desk, setDesk } from "@/lib/desk";
import { chatFor, thoroughIn } from "@/lib/thorough";
import { allSaved, browserOn, deletedElsewhere, serverInUse } from "./fake-server";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, eventually, key, MODELS, openApp, press, resetApp, toolCall, type } from "./ui-app";
import { answers, box, card, cards, choose, front, newChat, openOld, plan, QUESTION, questions, report, saved, say, steady, SYNC, title, wait } from "./thorough-kit";

/* eslint-disable @typescript-eslint/no-explicit-any */
let bodies: any[];
let reply: (body: any) => Response;
beforeEach(async () => {
  await resetApp();
  reply = () => sse("Four berths.");
  bodies = stubOpenRouter(MODELS, (b) => reply(b));
});
afterEach(closeApp);

// ---- Answer quickly instead --------------------------------------------------

test("a quick answer for a plan further up says that everything after it goes, and waits for Send", async () => {
  await openApp(steady);
  await plan();
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await press("Answer quickly instead", await until(() => control("Answer quickly instead", card()) && card()));
  await until(() => front().querySelector(".composer-editing"));
  expect(front().querySelector(".composer-editing")!.textContent).toContain("replaces everything after it");
  expect(box().value).toBe(QUESTION);
  await wait(300);
  expect(questions()).toEqual([QUESTION, "How many berths are there?"]);
  expect((await saved()).messages).toHaveLength(4);
  expect(bodies).toHaveLength(1);
  // and Cancel leaves it at that
  await press("Cancel", front());
  expect(front().querySelector(".composer-editing")).toBeNull();
  expect(front().querySelector(".composer.thorough")).toBeNull();
});

test("a quick answer, and an edit, keep to the filter that the card shows", async () => {
  const { engine } = await openApp(steady);
  await plan("what was decided");
  await choose();
  await press("Filter", $(".to-read")!);
  await press(/^Work/, await until(() => $(".to-read .picker-list")));
  await until(() => card().querySelector(".msg-scope")?.textContent?.includes("Only looking at Work"));
  await press("Edit", front().querySelector(".row-user")!);
  await until(() => box().value === "what was decided");
  expect(front().querySelector(".composer .chips")?.textContent).toContain("Work");
  await press("Cancel", front());

  reply = (b) => (b.messages.at(-1).role === "tool" ? sse("Done.") : toolCall("search_notes", { query: "what was decided about sleep" }));
  const before = engine.named("search").length;
  await press("Answer quickly instead", await until(() => control("Answer quickly instead", card()) && card()));
  await until(() => bodies.length === 2);
  expect(engine.named("search").slice(before).map((c) => (c.args[1] as any).filters)).toEqual([expect.objectContaining({ folder: "Work" })]);
});

// ---- reports without a chat --------------------------------------------------

test("a report without a chat can still be opened after its question was edited, and pressed twice it is one chat", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report()) });
  await openOld();
  await openOld();
  expect($$(".view")).toHaveLength(2); // the first, empty chat and this one
  await press("Edit", front().querySelector(".row-user")!);
  await until(() => box().value === "How did the berths change?");
  type(box(), "what is still open about offline sync");
  await press("Find the notes to read", front());
  await until(() => questions()[0] === "what is still open about offline sync");
  const chat = await saved();
  expect(chat.id).not.toBe("old");

  await wait(50);
  await openOld(); // at once, with that chat still in front
  await until(() => card().querySelector(".coverage"));
  await newChat();
  await wait(600);
  await openOld();
  expect(questions()).toEqual(["How did the berths change?"]);
  expect(front().textContent).toContain("zebra crossing");
  expect((await getChat(chat.id))!.messages[0].parts).toEqual([{ type: "text", text: "what is still open about offline sync" }]);
});

test("what was typed under a report without a chat is still there after another chat", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report()) });
  await openOld();
  type(box(), "half a thought");
  await newChat();
  await wait(600);
  await openOld();
  expect(box().value).toBe("half a thought");
});

test("a report whose chat was deleted opens again, also after another edit", async () => {
  await openApp(steady);
  await plan();
  await press("Start reading", card());
  await until(() => $(".coverage"));
  await eventually(async () => thoroughIn((await saved()).messages[1])?.report);
  await press(`Delete chat ${QUESTION}`);
  await press("Delete?");
  await until(() => front().querySelector(".starter"));
  await eventually(async () => !(await listChats()).length);
  await wait(200);
  await press(/^Reports/);
  await press(new RegExp(`^${QUESTION}`), $(".sidebar .side-scroll")!);
  await until(() => card()?.querySelector(".coverage"));
  await say("And since?");
  await until(() => answers() === 1);
  expect((await saved()).messages).toHaveLength(4);
});

// ---- other tabs and devices --------------------------------------------------

/** What the plan in front becomes when another tab starts it. */
async function startElsewhere(analysis: { put: (r: ReturnType<typeof report>) => void }) {
  const chat = await saved();
  analysis.put(report({ id: "theirs", state: "running", markdown: "" }));
  await setThorough(chat.id, chat.messages[1].id, { scope: { kind: "relevant" }, report: "theirs" });
  return chat;
}
/** An answer that is written piece by piece. */
function writing() {
  const line = (delta: object, finish_reason?: string) => new TextEncoder().encode(`data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta, ...(finish_reason && { finish_reason }) }] })}\n\n`);
  let to!: ReadableStreamDefaultController;
  const response = new Response(new ReadableStream({ start: (c) => void (to = c) }), { headers: { "content-type": "text/event-stream" } });
  return {
    response,
    write: (content: string) => to.enqueue(line({ role: "assistant", content })),
    end: (content: string) => {
      to.enqueue(line({ content }));
      to.enqueue(line({}, "stop"));
      to.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
      to.close();
    },
  };
}
const held = async (id: string) => thoroughIn((await getChat(id))!.messages[1])?.report;

test("a reading started in another tab shows here as soon as this one is used again", async () => {
  const { analysis, engine } = await openApp(steady);
  await plan();
  engine.setStatus({ state: "blocked" });
  await until(() => $(".blocked"));
  const chat = await startElsewhere(analysis);
  await press("Use askvault here", $(".blocked")!);
  await until(() => card()?.querySelector(".run"));
  expect(control("Start reading")).toBeUndefined();
  expect(analysis.started).toHaveLength(0);
  expect(await held(chat.id)).toBe("theirs");
});

test("and when the window is looked at again", async () => {
  const { analysis } = await openApp(steady);
  await plan();
  await startElsewhere(analysis);
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => card()?.querySelector(".run"));
  expect(control("Start reading")).toBeUndefined();
});

test("Start looks once more, so what another tab reads isn't paid for twice", async () => {
  const { analysis } = await openApp(steady);
  await plan();
  const chat = await startElsewhere(analysis);
  await press("Start reading", card()); // this tab hasn't heard of it
  await until(() => card()?.querySelector(".run"));
  expect(analysis.started).toHaveLength(0);
  expect(await held(chat.id)).toBe("theirs");
});

test("a tick here doesn't take away a report that was started elsewhere, and shows it", async () => {
  const { analysis } = await openApp(steady);
  await plan();
  await choose();
  const chat = await startElsewhere(analysis);
  $$(".plan-list input")[0].click();
  await until(() => card()?.querySelector(".run"));
  expect(await held(chat.id)).toBe("theirs");
});

test("a question from a second device doesn't make a reading look as if it never started", async () => {
  const { analysis } = await openApp({ ...steady, pace: 100 });
  await plan();
  await allSaved();
  const here = desk();
  const there = await browserOn(serverInUse());
  const before = await saved(); // what the second device has
  await press("Start reading", card());
  await until(() => $(".run-running"));
  await eventually(async () => held(before.id));
  await allSaved();
  const turn = (id: string, role: string, text: string) => ({ id, role, parts: [{ type: "text", text }] }) as never;
  setDesk(there);
  await saveTurn({ id: before.id, model: before.model, vaultLabel: before.vaultLabel, messages: [...before.messages, turn("q2", "user", "And the moorings?"), turn("a2", "assistant", "Six.")] });
  setDesk(here);
  await allSaved(there);
  await here.refresh();
  await until(() => front().textContent!.includes("Six."));
  expect(card().textContent).not.toContain("No note was read");
  expect(await held(before.id)).toBe("r1");
  expect(analysis.started).toHaveLength(1);
});

test("a newer version of the open chat from a file isn't undone by the next question", async () => {
  const turn = (id: string, role: string, text: string) => ({ id, role, metadata: role === "assistant" ? { model: "maker/steady" } : { filters: {} }, parts: [{ type: "text", text }] });
  const start = [turn("q1", "user", "One?"), turn("a1", "assistant", "First.")];
  const chat = { id: "c1", title: "Berths", model: "maker/steady", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1, messages: start } as unknown as StoredChat;
  await putChat(chat);
  await openApp(steady);
  await press(/^Berths/, $(".sidebar")!);
  await until(() => front().textContent!.includes("First."));
  const file = { app: "askvault", chats: [{ ...chat, updatedAt: 50, messages: [...start, turn("q2", "user", "Two?"), turn("a2", "assistant", "Imported answer.")] }], reports: [] };
  await press(/settings/i);
  await press(/^Storage/);
  const input = await until(() => $<HTMLInputElement>('input[accept="application/json,.json"]'));
  Object.defineProperty(input, "files", { value: [{ text: async () => JSON.stringify(file) }], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => document.body.textContent!.includes("Imported 1 chat."));
  key("Escape");
  await until(() => front().textContent!.includes("Imported answer."));
  await say("Three?");
  await until(() => front().textContent!.includes("Four berths."));
  await eventually(async () => (await getChat("c1"))!.messages.length === 6);
  expect(JSON.stringify((await getChat("c1"))!.messages)).toContain("Imported answer.");
});

// ---- stopping ----------------------------------------------------------------

test("a deleted chat calls off every reading in it, also one that is only about to go on", async () => {
  const { analysis } = await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ state: "paused", markdown: "" })) });
  await openOld();
  await say("And now?");
  await until(() => answers() === 1);
  await saved();
  await press(/^Chats/);
  await press("Delete chat How did the berths change?");
  await press("Delete?");
  await until(() => front().querySelector(".starter"));
  expect(analysis.paused).toContain("old");
});

test("a reading that only gets going after its chat was deleted is stopped", async () => {
  let go = () => {};
  const { analysis, workspace } = await openApp({ ...steady, pace: 60, prepare: ({ workspace }) => {
    const { start } = workspace.analysis;
    workspace.analysis.start = async (p) => (await new Promise<void>((r) => (go = r)), start(p));
  } });
  await plan();
  await saved();
  await press("Start reading", card());
  await wait(30);
  await press(`Delete chat ${QUESTION}`);
  await press("Delete?");
  await until(() => front().querySelector(".starter"));
  go();
  await eventually(async () => (await workspace.analysis.list())[0]?.state === "paused");
  expect(analysis.paused).toEqual(["r1"]);
  expect(await listChats()).toHaveLength(0);
});

test("starting while another answer is written keeps both", async () => {
  await openApp({ ...steady, pace: 10 });
  await plan();
  const stream = writing();
  reply = () => stream.response;
  stream.write("Four ");
  await say("How many?");
  await until(() => answers() === 1);
  await press("Start reading", cards()[0]);
  await until(() => $(".coverage"));
  stream.end("berths.");
  await until(() => front().textContent!.includes("Four berths."));
  await eventually(async () => JSON.stringify((await saved()).messages[3] ?? "").includes("Four berths."));
  expect(thoroughIn((await saved()).messages[1])?.report).toBe("r1");
});

// ---- what it cost ------------------------------------------------------------

test("a report that cost money is still counted after it was deleted, as an unknown cost", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ cost: 1.25, estimatedCost: 1 })) });
  await openOld();
  await until(() => $(".cost")!.textContent!.includes("$1.25"));
  expect($(".cost")!.title).toBe("1 report, whose tokens aren't counted here.");
  await press("Delete report Berths over the years");
  await press("Delete?");
  await until(() => card().textContent!.includes("This report isn’t here."));
  await until(() => $(".cost")!.title.includes("The cost of 1 isn't known."));
  expect($(".cost")!.textContent).toMatch(/unknown/i);
});

test("a report whose price isn't known isn't called free", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ estimatedCost: null, cost: 0, model: "someone/new" })) });
  await openOld();
  expect(card().querySelector(".foot-meta")!.textContent).toContain("cost unknown");
  await press("Read wide", card());
  expect($(".wide-head")!.textContent).toContain("cost unknown");
});

test("a damaged report in a chat doesn't stop its next question", async () => {
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ notes: [{ path: SYNC, hash: "h", status: "read" }] as any })) });
  const chat = { id: "c1", title: "Berths", model: "maker/steady", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1, messages: [
    { id: "q", role: "user", metadata: { thorough: true }, parts: [{ type: "text", text: "How did it go?" }] },
    { id: "a", role: "assistant", metadata: { vaultId: "fake" }, parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "old" } }] },
  ] } as unknown as StoredChat;
  await putChat(chat);
  await closeApp();
  await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ notes: [{ path: SYNC, hash: "h", status: "read" }] as any })) });
  await press(/^Berths/, $(".sidebar")!);
  await until(() => card());
  await say("And now?");
  await until(() => answers() === 1);
  expect(JSON.stringify(bodies[0].messages)).toContain("can't be read any more");
});

test("a model that only read for a report isn't announced as a new one", async () => {
  await openApp(); // on the best free one
  $(".topbar .switcher-trigger")!.click();
  await press(/^Steady/, $(".topbar .switcher")!);
  await until(() => $(".switcher-own"));
  await plan();
  await press("Start reading", card());
  await until(() => $(".coverage"));
  await say("How many?");
  await until(() => answers() === 1);
  expect(front().querySelector(".marker")).toBeNull();
  expect(title()).toBe("");
});

test("Start in a chat that another device deleted meanwhile goes on, and keeps the chat", async () => {
  const { analysis } = await openApp({ ...steady, pace: 30 });
  await plan();
  await deletedElsewhere("chat", (await saved()).id);
  await wait(100);
  expect(title()).toMatch(/relevant/); // the chat is still open here
  await press("Start reading", card());
  await until(() => card().querySelector(".coverage"));
  expect(analysis.paused).toEqual([]);
  expect(thoroughIn((await saved()).messages[1])?.report).toBe("r1");
});

test("deleting one of two chats with the same report leaves it going in the other, and so does an edit", async () => {
  const old = report({ state: "paused", markdown: "", notes: [SYNC, "Projects/Kitchen/Suppliers.md"].map((path) => ({ path, hash: "", status: "waiting" as const, findings: [] })) });
  // two devices each went on from it
  for (const [id, title] of [["c1", "From the laptop"], ["c2", "From the desk"], ["c3", "From the phone"]]) await putChat({ ...chatFor(old, id), title, titleCustom: true, updatedAt: 10 });
  const { workspace, analysis } = await openApp({ ...steady, pace: 400, prepare: ({ analysis }) => void analysis.put(old) });
  await press(/^From the laptop/, $(".sidebar")!);
  await press("Continue", await until(card));
  await until(() => $(".run-running"));
  await press("Delete chat From the desk");
  await press("Delete?");
  await eventually(async () => (await listChats()).length === 2);
  await press("Edit", front().querySelector(".row-user")!);
  await press("Ask", front());
  type(box(), "Something else?");
  await say("Something else?");
  await until(() => answers() === 1);
  await wait(50);
  expect((await workspace.analysis.get("old"))!.state).toBe("running");
  expect(analysis.paused).toEqual([]);
});

test("a thorough question that is being edited is still one after a look at another chat", async () => {
  await openApp(steady);
  await say("How many berths are there?");
  await until(() => answers() === 1);
  await saved();
  await newChat();
  await plan();
  await wait(600);
  await press("Edit", front().querySelector(".row-user")!);
  await until(() => box().value === QUESTION);
  await press(/^How many berths/, $(".sidebar")!);
  await until(() => questions()[0] === "How many berths are there?");
  expect(front().querySelector(".composer.thorough")).toBeNull();
  await press(new RegExp(`^${QUESTION}`), $(".sidebar")!);
  await until(() => box().value === QUESTION);
  expect(front().querySelector(".composer-editing")).toBeTruthy();
  expect(front().querySelector(".composer.thorough")).toBeTruthy();
});

const warning = () => /quote.* in the notes/.test(front().textContent!);
test("a made-up quote stays marked when the report comes after it, or gets another name", async () => {
  reply = () => sse(`Your note says "we will certainly move the whole company to Lisbon before the summer" (${SYNC}:3).`);
  const { workspace } = await openApp({ ...steady, pace: 40 });
  await plan();
  await press("Start reading", card());
  await until(() => $(".run-running"));
  await say("And the moorings?");
  await until(() => answers() === 1);
  await until(warning);
  expect($(".coverage")).toBeNull(); // it isn't there yet
  await until(() => card().querySelector(".coverage"));
  expect(warning()).toBe(true);
  await eventually(async () => (await saved()).messages.length === 4);
  await wait(20);
  await workspace.analysis.rename("r1", "Harbour decisions");
  await newChat();
  await wait(600); // the chat that was left closes
  await press(new RegExp(`^${QUESTION}`), $(".sidebar .side-scroll")!);
  await until(() => answers() === 1);
  await until(() => card()?.querySelector(".coverage"));
  await until(warning);
});
