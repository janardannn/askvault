// @vitest-environment jsdom
/** What every new chat starts with, set once. */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { putChat, type StoredChat } from "@/lib/chats";
import { getSettings, startWith } from "@/lib/settings";
import { serverInUse, startDesk } from "./fake-server";
import { stubBrowser, stubOpenRouter, until } from "./helpers";
import { $, ask, closeApp, control, MODELS, openApp, press, resetApp, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const says = (text: string) =>
  new Response(`data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
let bodies: any[];
const front = () => $(".view:not([hidden])")!;
const web = () => control("Web", front())!;
const isOn = (el: HTMLElement) => el.getAttribute("aria-pressed") === "true";
const layout = () => control(/^Format: /, front())?.textContent;
const answered = () => until(() => front().querySelector(".msg-foot"));
const canSearch = (body: any) => JSON.stringify(body.tools ?? []).includes("search_web");
async function settings() {
  await press("Settings");
  await press("New chats", await until(() => $(".settings-nav")));
  return until(() => $(".settings-body"));
}

beforeEach(async () => {
  await resetApp();
  bodies = stubOpenRouter(MODELS, () => says("Fine."));
});
afterEach(async () => {
  await closeApp();
  stubBrowser();
  vi.unstubAllGlobals();
});

test("web search is switched on once, and is on in this new chat and the next ones", async () => {
  await openApp();
  expect(isOn(web())).toBe(false);
  const body = await settings();
  expect(body.textContent).toContain("Lets the assistant look things up on the web when your notes aren’t enough.");
  await press("Start new chats with web search", body);
  expect(getSettings().starts).toEqual({ web: true, mode: "ask" });
  expect(body.textContent).toContain("The words it searches for can come from your notes."); // who gets what is said here
  await press("Close");
  await until(() => isOn(web()));
  expect(front().textContent).not.toContain("Web search is on."); // and not in every chat again
  await ask("What is new?");
  await answered();
  expect(canSearch(bodies[0])).toBe(true);
  await press("New chat", $(".sidebar")!);
  await until(() => front().querySelector(".starter") && isOn(web()));
});

test("a chat that is switched off stays so, and the next new one starts with it again", async () => {
  startWith({ web: true });
  await openApp();
  web().click();
  await until(() => !isOn(web()));
  await ask("Only from my notes?");
  await answered();
  expect(canSearch(bodies[0])).toBe(false);
  expect(isOn(web())).toBe(false);
  await press("New chat", $(".sidebar")!);
  await until(() => front().querySelector(".starter") && isOn(web()));
});

test("a chat from before keeps what its last question had", async () => {
  startWith({ web: true });
  const old = { id: "old", title: "An old chat", model: "maker/steady", vaultLabel: "x", createdAt: 1, updatedAt: 1, messages: [{ id: "u", role: "user", parts: [{ type: "text", text: "Hi" }] }, { id: "a", role: "assistant", parts: [{ type: "text", text: "Hello." }] }] } as unknown as StoredChat;
  await putChat(old);
  await openApp();
  await press(/^An old chat/, $(".sidebar")!);
  await until(() => front().querySelector(".bubble-user"));
  expect(isOn(web())).toBe(false);
});

test("it can also be set from the message box, where it was switched on", async () => {
  await openApp();
  web().click();
  await press("Start every chat with it");
  expect(getSettings().starts.web).toBe(true);
  await until(() => !control("Start every chat with it"));
  expect(isOn(web())).toBe(true);
});

test("a layout counts for every question, unless another one is chosen for it", async () => {
  await openApp();
  await press("Table", await settings());
  await press("Close");
  await until(() => layout()!.includes("Table"));
  await ask("My berths?");
  await answered();
  expect(JSON.stringify(bodies[0].messages)).toContain("Lay the answer out as a Markdown table");
  await until(() => layout()!.includes("Table")); // for the next question too
  await press("Auto", await settings());
  expect(getSettings().starts).not.toHaveProperty("format");
});

test("what only the settings chose isn't kept as something unsent", async () => {
  startWith({ web: true, format: "short" });
  await openApp();
  await press("New chat", $(".sidebar")!);
  type(await until(() => front().querySelector<HTMLElement>(".composer textarea")), "Half a question");
  await press("New chat", $(".sidebar")!);
  await until(() => front().querySelector<HTMLTextAreaElement>(".composer textarea")!.value === "Half a question" || front().querySelector(".starter"));
  expect(layout()).toContain("Short");
});

test("new chats can start in Thorough", async () => {
  await openApp();
  await press("Thorough", await settings());
  expect(getSettings().starts.mode).toBe("thorough");
  await press("Close");
  await press("New chat", $(".sidebar")!);
  await until(() => control("Find the notes to read", front()) || front().textContent!.includes("Reads every chosen note in full."));
});

test("the memory, the model and the effort are there as well", async () => {
  await openApp();
  const body = await settings();
  await press("Use my memory in chats", body);
  expect(getSettings().memory.use).toBe(false);
  expect(body.textContent).toContain("Model for all chats and analyses");
  await press("High", body);
  expect(getSettings().effort).toBe("high");
});

test("damaged defaults are left out", async () => {
  const server = serverInUse();
  server.put("setting", "settings", { starts: { web: "yes", mode: "other", format: "poem" } });
  await startDesk(server);
  expect(getSettings().starts).toEqual({ web: false, mode: "ask" });
});
