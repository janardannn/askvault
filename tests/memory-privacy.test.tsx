// @vitest-environment jsdom
/** What learning and the memory never send: folders that are left out, what was said while they were off, and what was deleted. */

import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Report } from "@/lib/analysis/types";
import { putChat, type StoredChat } from "@/lib/chats";
import { dropKept, keepOpen } from "@/lib/lock-store";
import { makeLock } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import { Memory } from "@/lib/memory/memory";
import { useLearning } from "@/lib/memory/use-learning";
import { putReport } from "@/lib/reports";
import { getSettings, leaveOut, saveSettings } from "@/lib/settings";
import { FakeRemote } from "./fake-remote";
import { allSaved, serverInUse } from "./fake-server";
import { stubBrowser, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, MODELS, openApp, press, resetApp, toolCall, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const says = (text: string) =>
  new Response(`data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 9, completion_tokens: 9, total_tokens: 18, cost: 0.0002 } })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
const NOTHING = JSON.stringify({ steps: [] });
const isLearning = (body: any) => /<said by=|<note name=/.test(JSON.stringify(body.messages));
let bodies: any[];
let answer: (body: any) => Response | Promise<Response>;
let learns: (body: any) => Response | Promise<Response>;
let remote: FakeRemote;
const learned = () => bodies.filter(isLearning).map((b) => JSON.stringify(b.messages));
const pause = (ms = 300) => new Promise<void>((r) => setTimeout(r, ms));

const NOTES = { "Private/Health.md": { text: "# Health\n\nTablets for the heart.", date: "2026-01-02" }, "Work/Two.md": { text: "# Two\n\nPlan.", date: "2026-01-03" } };
const long = (what: string) => ({ text: `# ${what}\n\n${`${what} secret words. `.repeat(1_100)}`, date: "2026-01-02" });
const said = (role: string, id: string, text: string, more: object[] = [], metadata?: object) => ({ id, role, parts: [...more, { type: "text", text }], ...(metadata && { metadata }) });
const quiet = (over: Omit<Partial<StoredChat>, "messages"> & { messages: any[] }): StoredChat => ({ id: "c1", title: "Talk", model: "nvidia/super:free", vaultLabel: "x", createdAt: 1, updatedAt: Date.now() - 20 * 60_000, ...over });

/** A passphrase that is open in this browser, and a memory behind it. */
async function prepare({ learn = true, open = true } = {}) {
  remote = new FakeRemote();
  const { saved, key } = await makeLock("a fine passphrase", 100_000);
  await new LockedItems(remote, "lock").save("key", JSON.stringify(saved));
  await keepOpen(key, "ada", saved.salt, 60);
  const memory = await Memory.open(remote, key, 0);
  memory.steps([{ do: "add", id: "sea", kind: "theme", title: "Sailing" }], { kind: "self", id: "", title: "", at: 1 });
  await memory.save();
  memory.close();
  if (!open) await dropKept();
  saveSettings({ memory: { use: true, learn, since: 0 } });
  return key;
}
const inFront = (s: string) => $$(`.view:not([hidden]) ${s}`);
const answered = (n: number) => until(() => inFront(".msg-foot").length === n);
const toMemorySettings = async () => {
  await press("Settings");
  await press("Memory", await until(() => $(".settings-nav")));
};
const closeSettings = () => press(/Close/, $("[role=dialog]") ?? document);

beforeEach(async () => {
  await resetApp();
  answer = () => says("Fine.");
  learns = () => says(NOTHING);
  bodies = stubOpenRouter(MODELS, (body) => (isLearning(body) ? learns(body) : answer(body)));
});
afterEach(async () => {
  await closeApp();
  stubBrowser();
  Reflect.deleteProperty(navigator, "locks");
  vi.unstubAllGlobals();
});

// ---- chats that say something from a folder that is left out by now

test("an answer from a folder that was left out since isn't learned from when the memory opens, nor tried again", async () => {
  await prepare({ open: false });
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  answer = (b) => (b.messages.at(-1).role === "tool" ? says("You take tablets for your heart.") : toolCall("read_note", { path: "Private/Health.md" }));
  await ask("What do I take?");
  await answered(1);
  await act(async () => leaveOut("v1", ["Private"]));
  await press("New chat");
  await act(async () => (await until(() => control("Memory is locked", $(".view:not([hidden]) .composer")!))).click());
  const field = await until(() => $<HTMLTextAreaElement>(".memory-view textarea"));
  await type(field, "a fine passphrase");
  await act(async () => field.form!.requestSubmit());
  await until(() => $(".memory-view")!.textContent!.includes("1 entr"));
  await pause();
  expect(learned()).toEqual([]);
  await act(async () => leaveOut("v1", [])); // taken back: what was passed over stays so
  await pause();
  expect(learned()).toEqual([]);
});

const report = { id: "r1", title: "Heart", question: "What do I take?", scope: { kind: "relevant" }, model: "m", vaultId: "v1", vaultLabel: "x", state: "done", notes: [{ path: "Private/Health.md", findings: [{}] }], unsure: [], droppedQuotes: 0, markdown: "Tablets for the heart.", estimatedCost: 0, cost: 0, createdAt: 1, updatedAt: 2 } as unknown as Report;
const thorough = { id: "a0", role: "assistant", parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "r1" } }] };
const linkTo = (kind: string, id: string) => ({ type: "data-attached", data: { kind, id, title: "Heart", tokens: 5, text: "You take tablets.", paths: [] } });

test.each<[string, any[]]>([
  ["a report in the chat", [said("user", "q0", "What do I take?"), thorough, said("user", "q", "And how many?"), said("assistant", "a", "Two tablets.")]],
  ["a report it was linked to", [said("user", "q", "How many?", [linkTo("report", "r1")]), said("assistant", "a", "Two tablets.")]],
  ["a chat it was linked to", [said("user", "q", "How many?", [linkTo("chat", "c0")]), said("assistant", "a", "Two tablets.")]],
  ["a report that is gone, so that nobody knows", [thorough, said("user", "q", "And how many?"), said("assistant", "a", "Two tablets.")].map((m) => (m === thorough ? { ...m, parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "gone" } }] } : m))],
])("the same when it only comes from %s", async (_, messages) => {
  await prepare();
  await putReport(report);
  await putChat(quiet({ id: "c0", memory: false, messages: [said("user", "q", "What do I take?"), said("assistant", "a", "Tablets.", [{ type: "tool-read_note", toolCallId: "t", state: "output-available", input: { path: "Private/Health.md" }, output: { path: "Private/Health.md", content: "x", page: 1, pages: 1 } }])] }));
  await putChat(quiet({ messages }));
  leaveOut("v1", ["Private"]);
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await pause(500);
  expect(learned()).toEqual([]);
});

test("the same chats are learned from while nothing is left out", async () => {
  await prepare();
  await putReport(report);
  await putChat(quiet({ messages: [thorough, said("user", "q", "And how many?"), said("assistant", "a", "Two tablets.")] }));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => learned().length === 1);
});

test("a folder that is left out while its chat is being read teaches nothing", async () => {
  const key = await prepare();
  let go = () => {};
  learns = () => new Promise((r) => (go = () => r(says(JSON.stringify({ steps: [{ do: "add", id: "a", kind: "theme", title: "Heart tablets", text: "" }] })))));
  await putChat(quiet({ messages: [said("user", "q", "What do I take?"), said("assistant", "a", "Tablets (Private/Health.md:3).")] }));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => learned().length === 1);
  leaveOut("v1", ["Private"]);
  go();
  await pause();
  const memory = await Memory.open(remote, key);
  expect(Object.values(memory.graph.nodes).map((n) => n.title)).toEqual(["Sailing"]);
  expect(memory.graph.seen).toEqual({ c1: "a" });
  expect(memory.graph.spent).toBeCloseTo(0.0002); // it was paid for all the same
});

test("a folder that was left out on another device counts as well", async () => {
  await prepare();
  await putChat(quiet({ updatedAt: Date.now() - 10 * 60_000 + 700, messages: [said("user", "q", "What do I take?"), said("assistant", "a", "Tablets (Private/Health.md:3).")] }));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await allSaved();
  serverInUse().put("setting", "settings", { ...getSettings(), excluded: { v1: ["Private"] } });
  await pause(1_200);
  expect(learned()).toEqual([]);
});

// ---- learning from notes

/** Two notes that are too long to go together, about to be learned from. Each request waits for `go`. */
async function startReading() {
  await prepare({ learn: false });
  const waiting: (() => void)[] = [];
  learns = () => new Promise((r) => waiting.push(() => r(says(NOTHING))));
  await openApp({ remote, vaultId: "v1", notes: { "Journal/One.md": long("One"), "Journal/Two.md": long("Two"), "Work/Three.md": long("Three") } });
  await toMemorySettings();
  await press("Choose notes");
  (await until(() => $$(".learn-notes label").find((l) => l.textContent?.includes("All 3 notes")))).click();
  await press("See the cost");
  await until(() => control("Learn from them"));
  return async (times = 6) => {
    for (let i = 0; i < times; i++) (waiting.splice(0).forEach((f) => f()), await pause(60));
  };
}
const about = () => learned().map((m) => /(One|Two|Three) secret words/.exec(m)?.[1]);

test("a folder that is left out while notes are read goes no further, and the rest does", async () => {
  const go = await startReading();
  await press("Learn from them");
  await until(() => learned().length === 1);
  await act(async () => leaveOut("v1", ["Journal"])); // as in another tab, so the page stays
  await go();
  expect(about()).toEqual(["One", "Three"]);
  await until(() => $(".learn-notes")?.textContent?.includes("2 notes are left out now, so nothing more was learned from them."));
});

test("the same between seeing the cost and starting, also when it was left out on another device", async () => {
  const go = await startReading();
  await allSaved();
  serverInUse().put("setting", "settings", { ...getSettings(), excluded: { v1: ["Journal"] } });
  await press("Learn from them");
  await go();
  expect(about()).toEqual(["Three"]);
});

test.each<[string, () => Promise<void>]>([
  ["going to another page of the settings", () => press("Notes", $(".settings-nav")!)],
  ["closing the settings", closeSettings],
])("reading notes ends with %s, where nobody could stop it any more", async (_, leave) => {
  const go = await startReading();
  await press("Learn from them");
  await until(() => learned().length === 1);
  expect($(".learn-notes")!.textContent).toContain("Keep this page open");
  await leave();
  await until(() => !$(".learn-notes"));
  await go();
  expect(learned()).toHaveLength(1);
});

test("with “Best free” the notes go to the free model, as chats do", async () => {
  const go = await startReading();
  await until(() => /goes to Super.*This model is free/.test($(".learn-notes p")!.textContent!));
  await press("Learn from them");
  await until(() => learned().length === 1);
  expect(bodies.find(isLearning).model).toBe("nvidia/super:free");
  await go();
});

// ---- what another device changed a moment ago

/** As another device does it: this browser hasn't heard of it. */
const leftOutElsewhere = async () => {
  await pause(); // finding a name for the chat looks for news as well
  await allSaved();
  serverInUse().put("setting", "settings", { ...getSettings(), excluded: { v1: ["Private"] } });
};
const lastOf = (what: any[]) => JSON.stringify(what.at(-1).messages);

test("a folder that was left out on another device is out of the very next question", async () => {
  await openApp({ remote: new FakeRemote(), vaultId: "v1", notes: NOTES });
  answer = (b) => (b.messages.at(-1).role === "tool" ? says("You take something.") : toolCall("read_note", { path: "Private/Health.md" }));
  await ask("What do I take?");
  await answered(1);
  expect(lastOf(bodies)).toContain("Tablets for the heart");
  await leftOutElsewhere();
  answer = () => says("Fine.");
  await ask("And how often?");
  await answered(2);
  expect(lastOf(bodies)).toContain("And how often?");
  expect(lastOf(bodies)).not.toContain("Tablets for the heart");
});

test("and out of a question that is sent again", async () => {
  await openApp({ remote: new FakeRemote(), vaultId: "v1", notes: NOTES });
  answer = (b) => (b.messages.at(-1).role === "tool" ? says("You take something.") : toolCall("read_note", { path: "Private/Health.md" }));
  await ask("What do I take?");
  await answered(1);
  answer = () => new Response(JSON.stringify({ error: { message: "no credit", code: 402 } }), { status: 402 });
  await ask("And how often?");
  const again = await until(() => control("Retry"));
  await leftOutElsewhere();
  answer = () => says("Fine.");
  const before = bodies.length;
  await act(async () => again.click());
  await answered(2);
  expect(bodies.length).toBeGreaterThan(before);
  expect(lastOf(bodies)).not.toContain("Tablets for the heart");
});

test("a server that doesn't answer holds a question up for no more than two seconds", async () => {
  await openApp({ remote: new FakeRemote(), vaultId: "v1", notes: NOTES });
  await allSaved();
  serverInUse().slow = 60_000;
  const asked = Date.now();
  await ask("Hello?");
  await until(() => bodies.length, 5_000);
  expect(Date.now() - asked).toBeLessThan(3_500);
  serverInUse().slow = 0;
});

test("the next tab only gets its turn when what was learned is saved, so that no chat is paid for twice", async () => {
  const key = await prepare();
  const seen: object[] = []; // by the next one, right when it may start
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (name: string, ...rest: any[]) => {
        await rest.at(-1)({ name });
        if (name === "askvault.learning") seen.push((await Memory.open(remote, key)).graph.seen);
      },
    },
  });
  remote.before = () => pause(200);
  await putChat(quiet({ messages: [said("user", "q", "I sail."), said("assistant", "a", "Nice.")] }));
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => seen.length);
  expect(seen[0]).toEqual({ c1: "a" });
});

// ---- what was said while learning was off, before "Forget everything", or while the memory was kept out

const DAY = 24 * 60 * 60_000;
const at = (time: number) => ({ createdAt: new Date(time).toISOString() });
const oldTalk = (over: object = {}) => {
  const time = Date.now() - DAY;
  return quiet({ createdAt: time, updatedAt: time, messages: [said("user", "q", "A private matter.", [], at(time)), said("assistant", "a", "I see.", [], at(time))], ...over });
};
/** Goes on with the only chat there is, and has it learned from. */
async function goOn() {
  await act(async () => (await until(() => $(".sidebar .lib-open"))).click());
  await until(() => inFront(".msg-foot").length === 1);
  await ask("Something new.");
  await answered(2);
  await press("New chat");
  await until(() => learned().length);
  await pause();
}

test("switching learning on again starts with what is said from then on", async () => {
  await prepare({ learn: false });
  await putChat(oldTalk());
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await toMemorySettings();
  await press("Learn from chats");
  expect(getSettings().memory.learn).toBe(true);
  await pause();
  expect(learned()).toEqual([]);
  await closeSettings();
  await goOn();
  expect(learned()).toHaveLength(1);
  expect(learned()[0]).toContain("Something new.");
  expect(learned()[0]).not.toContain("A private matter.");
});

test("after “Forget everything”, asking the last question again doesn't bring the old words back", async () => {
  await prepare();
  await putChat(oldTalk());
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => learned().length === 1);
  await pause();
  await toMemorySettings();
  await press("Forget everything");
  await press("Delete all of it?");
  await closeSettings();
  await goOn();
  expect(learned()).toHaveLength(2);
  await act(async () => (await until(() => $(".sidebar .lib-open"))).click());
  await answered(2);
  await act(async () => (inFront("button").filter((b) => b.textContent === "Edit").at(-1) as HTMLElement).click());
  await ask("Something newer.");
  await until(() => JSON.stringify(bodies.at(-1).messages).includes("Something newer."));
  await answered(2);
  await press("New chat"); // the last message that was learned from is gone by now
  await until(() => learned().length === 3);
  expect(learned()[2]).toContain("Something newer.");
  expect(learned()[2]).not.toContain("A private matter.");
});

test("letting the memory into a chat again doesn't send what was said while it was kept out", async () => {
  await prepare();
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await press("Memory", await until(() => $(".composer")));
  await ask("My sister is ill.");
  await answered(1);
  await press("Memory", $(".view:not([hidden]) .composer")!);
  await press("New chat");
  await pause();
  expect(learned()).toEqual([]);
  await goOn();
  expect(learned()[0]).toContain("Something new.");
  expect(learned()[0]).not.toContain("My sister is ill.");
});

// ---- who else gets the entries

const meaning = (over = {}) => ({ enabled: true, model: "baai/bge-m3", vaultId: "v1", providers: ["deepinfra"], ...over });
const compared = () => bodies.filter((b) => b.input).map((b) => JSON.stringify(b.input));

test("a yes to search by meaning from before the memory was named in it sends no entries", async () => {
  await prepare({ learn: false });
  saveSettings({ meaning: meaning() });
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await ask("Shall I go sailing?");
  await answered(1);
  expect(compared()).toEqual([]);
  await toMemorySettings();
  await until(() => $(".settings-body")?.textContent?.includes("Use it in chats"));
  expect($(".settings-body")!.textContent).not.toContain("so its company gets the entries too");
  await press("Search", $(".settings-nav")!);
  await until(() => $(".settings-body")?.textContent?.includes("Your memory is searched by words"));
  await closeSettings();
  await act(async () => saveSettings({ meaning: meaning({ memory: true }) }));
  await ask("And in winter, is it any good then?");
  await answered(2);
  expect(compared().join()).toContain("Sailing");
});

const rows = () => $$(".preview-dialog tbody tr").map((r) => r.textContent);
async function preview(text: string) {
  type(await until(() => $(".view:not([hidden]) .composer textarea")), text);
  (await until(() => $(".view:not([hidden]) .send-size"))).click();
  await until(() => $(".preview-dialog"));
  const said = rows();
  const total = $(".preview-dialog tfoot td")!.textContent;
  await press("Close", $(".preview-dialog")!);
  return { said, total };
}

test("“What will be sent” names the memory and counts it, unless none of it goes along", async () => {
  await prepare({ learn: false });
  await openApp({ remote, vaultId: "v1", notes: NOTES });
  await until(() => control("Memory", $(".composer")!));
  const { said, total } = await preview("Shall I go sailing?");
  const row = said.find((r) => r!.startsWith("What fits from your memory"))!;
  expect(row).toMatch(/^What fits from your memory\d+$/);
  await press("Memory", $(".view:not([hidden]) .composer")!); // kept out of this chat
  const without = await preview("Shall I go sailing?");
  expect(without.said.join()).not.toContain("memory");
  expect(total).not.toBe(without.total);
  await press("Memory", $(".view:not([hidden]) .composer")!);
  await act(async () => saveSettings({ meaning: meaning({ memory: true }) }));
  expect((await preview("Shall I go sailing?")).said.join()).toContain("What fits from your memory, at most");
  await ask("Shall I go sailing?");
  await answered(1);
  expect(lastOf(bodies.filter((b) => b.messages))).toContain("<memory");
});

test("wherever a passphrase can be set, it says that a small model reads the chats, and where to switch that off", async () => {
  const LEARNS = "With every answer, a small model reads your question, the answer and the notes that were opened for it, to learn from them, with your key.";
  await openApp({ remote: new FakeRemote(), vaultId: "v1", notes: NOTES });
  await press("Settings");
  await press("Passphrase", await until(() => $(".settings-nav")));
  await until(() => $(".settings-body")?.textContent?.includes(LEARNS));
  await press("Memory", $(".settings-nav")!);
  await until(() => $(".memory-closed")?.textContent?.includes(LEARNS));
  await press("Learn from chats"); // also before there is a memory
  expect(getSettings().memory.learn).toBe(false);
  await until(() => !$(".memory-closed")!.textContent!.includes(LEARNS)); // which isn't true any more
});

test("the page for leaving out folders says what the memory keeps", async () => {
  await openApp({ remote: new FakeRemote(), vaultId: "v1", notes: NOTES });
  await press("Settings");
  await press("Notes", await until(() => $(".settings-nav")));
  await until(() => $(".settings-body")?.textContent?.includes("What the memory learned from them stays, and is sent when it fits a question, until you delete it there."));
});

test("a chat that is gone by the time it would be learned from is passed over, without asking again and again", async () => {
  const memory = await Memory.open(new FakeRemote(), (await makeLock("a fine passphrase", 100_000)).key, 0);
  let chats = [quiet({ id: "gone", messages: [said("user", "q", "I sail."), said("assistant", "a", "Nice.")] })];
  const [mine, busy] = [new Set<string>(), new Set<string>()];
  const asked = vi.fn();
  const teacher = () => ({ ask: asked, model: "m", signal: new AbortController().signal });
  let drawn = 0;
  function Learns() {
    drawn++;
    useLearning({ memory, on: true, chats, mine, active: null, busy, teacher });
    return null;
  }
  const time = vi.spyOn(Date, "now");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Learns />));
  await pause();
  time.mockReturnValue(new Date().getTime() + 5 * 60_000); // its wait is over
  chats = []; // and the list has heard of it by now
  await act(async () => root.render(<Learns />));
  const before = drawn;
  await pause(500);
  root.unmount();
  time.mockRestore();
  expect(asked).not.toHaveBeenCalled();
  expect(drawn - before).toBeLessThan(5);
});
