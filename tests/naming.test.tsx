// @vitest-environment jsdom
/** Chats that get a name by themselves: once, never over the person's own words, and never at the price of sending what was left out. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { listChats } from "@/lib/chats";
import { leaveOut, saveSettings } from "@/lib/settings";
import { allSaved, comesFromElsewhere, serverInUse } from "./fake-server";
import type { FakeOptions } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, eventually, key, MODELS, openApp, press, resetApp, toolCall, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
let asked: any[];
let nameIt: () => Response | Promise<Response>;
let answer: (body: any) => Response | Promise<Response>;
const says = (content: unknown) => Response.json({ choices: [{ message: { content } }] });

beforeEach(async () => {
  await resetApp();
  asked = [];
  nameIt = () => says("Berths in spring");
  answer = () => sse("Four berths are free.");
  stubOpenRouter(MODELS, (body) => answer(body));
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string | Request, init: RequestInit) => {
    if (typeof init?.body !== "string" || !init.body.includes("You name chats")) return rest(url, init);
    asked.push(JSON.parse(init.body));
    return nameIt();
  });
});
afterEach(closeApp);

const titles = () => $$(".sidebar .lib-title").map((t) => t.textContent);
const answers = () => $$(".view:not([hidden]) .row-assistant .msg-foot").length;
const pause = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const saved = async () => (await listChats())[0];
const QUESTION = "How many berths are free in spring?";

async function askFirst(opts: FakeOptions = {}, question = QUESTION) {
  await openApp(opts);
  await ask(question);
  await until(() => answers() === 1);
}
async function rename(from: string, to: string) {
  await press(`Rename ${from}`, $(".sidebar")!);
  const field = await until(() => $<HTMLInputElement>(`input[aria-label="New name for ${from}"]`));
  type(field, to);
  key("Enter", {}, field);
}

test("a chat gets its name once, after the first answer", async () => {
  await askFirst();
  await until(() => titles().includes("Berths in spring"));
  expect(await saved()).toMatchObject({ title: "Berths in spring", named: true });
  expect((await saved()).titleCustom).toBeFalsy();
  expect(JSON.stringify(asked)).toContain(QUESTION);
  expect(JSON.stringify(asked)).toContain("Four berths are free.");

  nameIt = () => says("Something else");
  await ask("And in autumn?");
  await until(() => answers() === 2);
  await pause();
  expect(asked).toHaveLength(1);
  expect(titles()).toEqual(["Berths in spring"]);
  await allSaved();
  expect(serverInUse().data("chat", (await saved()).id).title).toBe("Berths in spring");
});

test("there is no name before there is an answer", async () => {
  let go = () => {};
  answer = () => new Promise((r) => (go = () => r(sse("Four."))));
  await openApp();
  await ask(QUESTION);
  await until(() => titles().includes(QUESTION));
  await pause();
  expect(asked).toHaveLength(0);
  go();
  await until(() => titles().includes("Berths in spring"));
});

test("with the switch off nothing is asked, and the first words stay", async () => {
  saveSettings((now) => ({ helps: { ...now.helps, name: false } }));
  await askFirst();
  await pause();
  expect(asked).toHaveLength(0);
  expect(titles()).toEqual([QUESTION]);
});

test("a name that was typed before the answer came is left alone, and nothing is asked", async () => {
  let go = () => {};
  answer = () => new Promise((r) => (go = () => r(sse("Four."))));
  await openApp();
  await ask(QUESTION);
  await until(() => titles().includes(QUESTION));
  await rename(QUESTION, "My own words");
  await until(() => titles().includes("My own words"));
  go();
  await until(() => answers() === 1);
  await pause();
  expect(asked).toHaveLength(0);
  expect(titles()).toEqual(["My own words"]);
});

test("a name that is typed while the other one is being made wins", async () => {
  let go = () => {};
  nameIt = () => new Promise((r) => (go = () => r(says("Berths in spring"))));
  await askFirst();
  await until(() => asked.length === 1);
  await rename(QUESTION, "My own words");
  await until(() => titles().includes("My own words"));
  go();
  await pause();
  expect(titles()).toEqual(["My own words"]);
  await allSaved();
  expect(serverInUse().data("chat", (await saved()).id)).toMatchObject({ title: "My own words", titleCustom: true });
});

test("also one that is typed on another device, which this one hasn't heard of", async () => {
  let go = () => {};
  nameIt = () => new Promise((r) => (go = () => r(says("Berths in spring"))));
  await askFirst();
  await until(() => asked.length === 1);
  await allSaved();
  const chat = await saved();
  serverInUse().put("chat", chat.id, { ...chat, title: "From my phone", titleCustom: true, editedAt: chat.updatedAt + 5 });
  go();
  await until(() => titles().includes("From my phone"));
  await pause();
  await allSaved();
  expect(serverInUse().data("chat", chat.id)).toMatchObject({ title: "From my phone", titleCustom: true });
});

test("a chat that was deleted meanwhile doesn't come back for its name", async () => {
  let go = () => {};
  nameIt = () => new Promise((r) => (go = () => r(says("Berths in spring"))));
  await askFirst();
  await until(() => asked.length === 1);
  await press(`Delete chat ${QUESTION}`, $(".sidebar")!);
  await press("Delete?", $(".sidebar")!);
  await until(() => !titles().length);
  go();
  await pause();
  expect(titles()).toEqual([]);
  expect(await listChats()).toEqual([]);
});

// ---- folders that are left out ---------------------------------------------------

const inTools = (body: any) => (body.messages.at(-1).role === "tool" ? sse("It says a lot.") : toolCall("search_notes", { query: "sleep" }));

test.each<[string, string, (body: any) => Response]>([
  ["in the question", "What is in Health/Sleep.md?", () => sse("Sorry, I can’t see it.")],
  ["in the answer", "How do I sleep?", () => sse("Badly (Health/Sleep.md:9).")],
  ["only in what was looked up", "How do I sleep?", inTools],
])("a chat that names a folder that is left out of any vault isn't sent for a name: %s", async (_, question, how) => {
  answer = how;
  leaveOut("another-vault", ["health"]);
  await askFirst({ vaultId: "this-vault" }, question);
  await pause();
  expect(asked).toHaveLength(0);
  expect(titles()).toEqual([question]);
});

test("the same chats do get a name while nothing is left out", async () => {
  answer = inTools;
  await askFirst({}, "How do I sleep?");
  await until(() => titles().includes("Berths in spring"));
});

test("a folder with a quotation mark in its name is recognised as well", async () => {
  answer = () => sse('Badly (My "own" things/Sleep.md:9).');
  leaveOut("another-vault", ['My "own" things']);
  await askFirst({}, "How do I sleep?");
  await pause();
  expect(asked).toHaveLength(0);
});

// ---- when it doesn't work ----------------------------------------------------------

test.each<[string, () => Response | Promise<Response>]>([
  ["an error", () => new Response("no", { status: 500 })],
  ["no credit", () => Response.json({ error: { message: "Add credit" } }, { status: 402 })],
  ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["a whole sentence", () => says("Sure! Here is a fitting name for the chat that you have sent me today")],
  ["a page of HTML", () => says("<html><body>502 Bad Gateway")],
  ["nothing", () => says("  ")],
  ["no words at all", () => says(null)],
])("the first words stay when the request ends in %s, and nobody is bothered with it", async (_, how) => {
  nameIt = how;
  await askFirst();
  await until(() => asked.length > 0);
  await pause();
  expect(titles()).toEqual([QUESTION]);
  expect((await saved()).named).toBeUndefined();
  expect($("[role=alert]")).toBeNull();
  const tries = asked.length;
  await ask("And in autumn?");
  await until(() => answers() === 2);
  await pause();
  expect(asked).toHaveLength(tries); // it was tried once
});

test("a chat that is opened again isn't named again", async () => {
  await askFirst();
  await until(() => titles().includes("Berths in spring"));
  await closeApp();
  nameIt = () => says("Something else");
  await openApp();
  await press(/^Berths in spring/, $(".sidebar")!);
  await until(() => answers() === 1);
  await ask("And in autumn?");
  await until(() => answers() === 2);
  await pause();
  expect(asked).toHaveLength(1);
  expect(titles()).toEqual(["Berths in spring"]);
});

test("opening an old chat, or one from another device, never asks for a name", async () => {
  await comesFromElsewhere("chat", "c1", {
    id: "c1", title: QUESTION, model: "maker/steady", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 2,
    messages: [{ id: "q", role: "user", parts: [{ type: "text", text: QUESTION }] }, { id: "a", role: "assistant", parts: [{ type: "text", text: "Four." }] }],
  });
  await openApp();
  await press(new RegExp(`^${QUESTION.slice(0, 20)}`), $(".sidebar")!);
  await eventually(async () => $$(".view:not([hidden]) .row-assistant").length === 1);
  await pause();
  expect(asked).toHaveLength(0);
  expect(control(/^Berths in spring/)).toBeUndefined();
});

test("a chat that starts with a question back gets its name from the first real answer", async () => {
  answer = (body) => (JSON.stringify(body.messages.at(-1)).includes("Closer") ? sse("The north pier.") : toolCall("ask_back", { question: "Better in what way?", choices: ["Cheaper", "Closer to home"] }));
  await askFirst({}, "Which pier is better?");
  await pause();
  expect(asked).toHaveLength(0);
  await press("Closer to home");
  await until(() => titles().includes("Berths in spring"));
  expect(JSON.stringify(asked)).toContain("The north pier.");
});
