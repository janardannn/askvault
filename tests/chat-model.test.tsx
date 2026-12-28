// @vitest-environment jsdom
/** One model for all chats, and a chat that has its own. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AUTO_FREE } from "@/lib/catalog";
import { listChats, putChat, saveTurn, setChatModel, type StoredChat } from "@/lib/chats";
import { checkChat } from "@/lib/storage/records";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, eventually, MODELS, openApp, press, resetApp } from "./ui-app";

beforeEach(resetApp);
afterEach(closeApp);

const FREE = "nvidia/super:free";
const STEADY = "maker/steady";
const top = () => $(".topbar .switcher")!;
const answers = () => $$(".view:not([hidden]) .row-assistant .md");
const question = (id: string, text: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text }] });
const stored = (over: Partial<StoredChat>): StoredChat => ({
  id: "c1", title: "Berths", model: FREE, vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1, messages: [question("u1", "berths?")], ...over,
});

async function choose(name: RegExp) {
  top().querySelector<HTMLElement>(".switcher-trigger")!.click();
  await press(name, top());
}

test("a model chosen at the top counts for that chat alone, and is saved with it", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("Done."));
  const onPref = vi.fn();
  await openApp({ props: { onPref } });

  await ask("first");
  await until(() => answers().length === 1);
  await choose(/^Steady/);
  await until(() => $(".switcher-own"));
  await ask("second");
  await until(() => answers().length === 2);
  expect(bodies.map((b) => b.model)).toEqual([FREE, STEADY]);
  expect(onPref).not.toHaveBeenCalled();
  expect((await eventually(async () => (await listChats()).find((c) => c.pref)))!.pref).toBe(STEADY);

  await press("New chat");
  await until(() => !$(".switcher-own"));
  await ask("in another chat");
  await until(() => bodies.length === 3);
  expect(bodies[2].model).toBe(FREE);

  await press(/^first/, $(".sidebar")!);
  await until(() => $(".switcher-own"));
  expect(top().textContent).toContain("Steady");
});

test("a chat without its own model follows the one for all chats, and one with its own doesn't", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("Done."));
  await putChat(stored({}));
  await putChat(stored({ id: "c2", title: "Tides", pref: FREE, messages: [question("u2", "tides?")] }));
  await openApp({ props: { pref: STEADY } });
  await press(/^Berths/, $(".sidebar")!);
  await ask("and now?");
  await until(() => bodies.length === 1);
  await press(/^Tides/, $(".sidebar")!);
  await until(() => $(".switcher-own"));
  await ask("and now?");
  await until(() => bodies.length === 2);
  expect(bodies.map((b) => b.model)).toEqual([STEADY, FREE]);
});

test("a chat can go back to the model for all chats, or give them its own", async () => {
  stubOpenRouter(MODELS, () => sse("Done."));
  await putChat(stored({ pref: STEADY }));
  const onPref = vi.fn();
  await openApp({ props: { onPref } });
  await press(/^Berths/, $(".sidebar")!);
  await until(() => $(".switcher-own"));
  top().querySelector<HTMLElement>(".switcher-trigger")!.click();
  await until(() => $(".switcher-chat"));
  expect($(".switcher-chat")!.textContent).toContain("Only this chat uses Steady. Other chats use the best free model");
  await press("Use the model for all chats", top());
  await until(() => !$(".switcher-own") && !$(".switcher-menu"));
  await eventually(async () => (await listChats())[0].pref === undefined);
  expect(onPref).not.toHaveBeenCalled();

  await choose(/^Steady/);
  await until(() => $(".switcher-own"));
  top().querySelector<HTMLElement>(".switcher-trigger")!.click();
  await press("Use this one for all chats", top());
  await until(() => !$(".switcher-own"));
  expect(onPref).toHaveBeenCalledExactlyOnceWith(STEADY);
  await eventually(async () => (await listChats())[0].pref === undefined);
});

test("choosing the model for all chats in a chat means following it", async () => {
  stubOpenRouter(MODELS, () => sse("Done."));
  await putChat(stored({ pref: STEADY }));
  await openApp({ props: { pref: AUTO_FREE } });
  await press(/^Berths/, $(".sidebar")!);
  await until(() => $(".switcher-own"));
  await choose(/^Best free/);
  await until(() => !$(".switcher-own"));
  await eventually(async () => (await listChats())[0].pref === undefined);
});

test("a thorough question in a chat uses that chat's model", async () => {
  stubOpenRouter(MODELS, () => sse("Done."));
  const { workspace } = await openApp();
  const plan = vi.spyOn(workspace.analysis, "plan");
  await choose(/^Steady/);
  await until(() => $(".switcher-own"));
  await press("Thorough");
  const box = await until(() => $(".view:not([hidden]) .composer textarea"));
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "what about berths?");
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await press("Find the notes to read");
  await until(() => plan.mock.calls.length);
  expect(plan.mock.calls[0][2]).toBe(STEADY);
});

test("saving a turn keeps the choice, and only a chat that exists can get one", async () => {
  await setChatModel("nowhere", STEADY);
  expect(await listChats()).toEqual([]);
  const turn = { id: "c3", messages: [question("u", "hi")], model: STEADY, vaultLabel: "V" };
  await saveTurn({ ...turn, pref: STEADY });
  await saveTurn(turn);
  const [chat] = await listChats();
  expect(chat.pref).toBe(STEADY);
  await saveTurn({ ...turn, pref: null });
  expect((await listChats())[0].pref).toBeUndefined();
  expect(checkChat({ ...chat })).toBeTruthy();
  expect(checkChat({ ...chat, pref: 7 })).toBeNull();
});
