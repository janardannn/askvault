// @vitest-environment jsdom
/** The memory in the whole window: its tab, its settings, what goes along with a question, and learning. */

import "fake-indexeddb/auto";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import { dropKept, keepOpen } from "@/lib/lock-store";
import { makeLock } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import { Memory } from "@/lib/memory/memory";
import { saveSettings } from "@/lib/settings";
import { FakeRemote } from "./fake-remote";
import { stubBrowser, until } from "./helpers";
import { $, $$, ask, closeApp, control, eventually, openApp, press, resetApp, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const says = (text: string) =>
  new Response(`data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 9, completion_tokens: 9, total_tokens: 18, cost: 0.0002 } })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
let answer: (body: any) => Response;
let bodies: any[];
let remote: FakeRemote;

/** A passphrase that is open in this browser, and a memory behind it. */
async function prepare(since = 0) {
  remote = new FakeRemote();
  const { saved, key } = await makeLock("a fine passphrase", 100_000);
  await new LockedItems(remote, "lock").save("key", JSON.stringify(saved));
  await keepOpen(key, "ada", saved.salt, 60);
  const memory = await Memory.open(remote, key, since);
  memory.steps([
    { do: "add", id: "sea", kind: "theme", title: "Sailing" },
    { do: "add", id: "boat", parent: "sea", kind: "point", title: "Boat is called Marlin", text: "A 1978 sloop.", sure: "said" },
  ], { kind: "self", id: "", title: "", at: 1 });
  await memory.save();
  memory.close();
  return key;
}
const last = () => JSON.stringify(bodies.at(-1).messages.at(-1));

beforeEach(async () => {
  await resetApp();
  bodies = [];
  answer = () => says("In Oslo.");
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url?.url ?? url).includes("/chat/completions")) return rest(url, init);
    bodies.push(JSON.parse(init.body));
    return answer(bodies.at(-1));
  });
});
afterEach(async () => {
  await closeApp();
  stubBrowser();
  vi.unstubAllGlobals();
});

test("a question takes along what fits, the answer says so, and one click shows it", async () => {
  await prepare();
  saveSettings({ memory: { use: true, learn: false, since: 0 } });
  await openApp({ remote });
  await until(() => control("Memory", $(".composer")!));
  await ask("Where does Marlin lie in winter?");
  await press(/2 from memory/);
  expect(last()).toContain("A 1978 sloop.");
  await press(/Boat is called Marlin/, $(".recalled")!);
  await until(() => $(".memory-view"));
  expect($(".node-card")!.textContent).toContain("A 1978 sloop.");
  expect($(".composer")!.closest("[hidden]")).not.toBeNull();
  await press("Back to the chat");
  await until(() => !$(".memory-view"));
  expect($(".composer")!.closest("[hidden]")).toBeNull();
  // nothing of its words is in what is saved
  const [chat] = await listChats();
  expect(JSON.stringify(chat)).not.toContain("sloop");
});

test("kept out of one chat, nothing goes along and nothing is learned, also when it is opened again", async () => {
  await prepare();
  saveSettings({ memory: { use: true, learn: false, since: 0 } });
  await openApp({ remote });
  await press("Memory", await until(() => $(".composer")));
  await ask("Where does Marlin lie in winter?");
  await until(() => $(".msg-foot"));
  expect(JSON.stringify(bodies)).not.toContain("sloop");
  expect((await listChats())[0].memory).toBe(false);
  await press("New chat");
  await until(() => $(".starter"));
  expect(control("Memory", $(".view:not([hidden]) .composer")!)!.getAttribute("aria-pressed")).toBe("true");
});

test("a chat that has gone quiet is learned from once, and can be undone", async () => {
  await prepare();
  saveSettings({ memory: { use: true, learn: true, since: 0 } });
  const at = Date.now() - 20 * 60_000;
  const text = (role: string, id: string, words: string) => ({ id, role, parts: [{ type: "text", text: words }] });
  await putChat({ id: "c1", title: "Berths", model: "nvidia/super:free", vaultLabel: "x", createdAt: at, updatedAt: at, messages: [text("user", "1", "My berth is in Oslo now."), text("assistant", "2", "Noted.")] } as StoredChat);
  answer = () => says(JSON.stringify({ steps: [{ do: "add", id: "a", parent: "#1", kind: "point", title: "Berth is in Oslo", text: "", sure: "said" }] }));
  await openApp({ remote });
  await press("Memory", await until(() => $("[role=tablist]")));
  await press("Show as a graph");
  await press("Learned");
  await until(() => $(".learned")?.textContent?.includes("Berth is in Oslo"));
  expect(bodies).toHaveLength(1);
  expect(JSON.stringify(bodies[0])).toContain("My berth is in Oslo now.");
  await press("Undo");
  await until(() => !$(".learned")?.textContent?.includes("Berth is in Oslo"));
  await new Promise((r) => setTimeout(r, 100));
  expect(bodies).toHaveLength(1); // not again, though it was undone
});

test("without a passphrase the tab asks for one, and chats work all the same", async () => {
  remote = new FakeRemote();
  await openApp({ remote });
  await press("Memory", await until(() => $("[role=tablist]")));
  await until(() => $(".memory-closed")?.textContent?.includes("A memory only you can open"));
  expect(control("Memory", $(".composer")!)).toBeUndefined();
  await ask("Where does Marlin lie?");
  await until(() => $(".msg-foot"));
  expect(JSON.stringify(bodies[0])).toContain("You have no memory of other chats here");
});

test("in Settings it can be switched off, forgotten, and the passphrase locked", async () => {
  const lock = await prepare();
  saveSettings({ memory: { use: true, learn: false, since: 0 } });
  await openApp({ remote });
  await until(() => control("Memory", $(".composer")!));
  await press("Settings");
  await press("Memory", await until(() => $(".settings-nav")));
  await until(() => $(".settings-body")?.textContent?.includes("2 entries in 1 theme"));
  await press("Use the memory in chats");
  await until(() => !control("Memory", $(".composer")!));
  await press("Forget everything");
  await press("Delete all of it?");
  await until(() => $(".settings-body")?.textContent?.includes("Nothing remembered yet"));
  await eventually(async () => !Object.keys((await Memory.open(remote, lock)).graph.nodes).length);
  await press("Passphrase", $(".settings-nav")!);
  await press("Lock now");
  await until(() => control("Open", $(".settings-body")!) ?? $(".settings-body")!.textContent?.includes("Your passphrase"));
});

test("what was deleted can be forgotten for good too, when nothing else is left", async () => {
  const lock = await prepare();
  saveSettings({ memory: { use: true, learn: false, since: 0 } });
  const elsewhere = await Memory.open(remote, lock);
  elsewhere.steps(Object.keys(elsewhere.graph.nodes).map((id) => ({ do: "delete", id })), { kind: "self", id: "", title: "Changed by you", at: 2 });
  await elsewhere.save();
  const text = async () => JSON.stringify((await Memory.open(remote, lock)).graph);
  expect(await text()).toContain("Sailing");
  await openApp({ remote });
  await press("Settings");
  await press("Memory", await until(() => $(".settings-nav")));
  await until(() => $(".settings-body")?.textContent?.includes("Nothing remembered yet"));
  await press("Forget everything");
  await press("Delete all of it?");
  await until(() => $(".settings-body")?.textContent?.includes("There is nothing to forget yet."));
  await eventually(async () => !(await text()).includes("Sailing"));
});

test("notes are read once the price was shown, folder by folder", async () => {
  await prepare();
  saveSettings({ memory: { use: true, learn: false, since: 0 } });
  answer = () => says(JSON.stringify({ steps: [{ do: "add", id: "a", parent: null, kind: "theme", title: "Harbour life", text: "", sure: "concluded" }] }));
  await openApp({ remote, notes: { "Journal/One.md": { text: "# One\n\nThe harbour was quiet.", date: "2026-01-02" }, "Work/Two.md": { text: "# Two\n\nSecret plan.", date: "2026-01-03" } } });
  await press("Settings");
  await press("Memory", await until(() => $(".settings-nav")));
  await press("Choose notes");
  (await until(() => $$(".check-list label").find((l) => l.textContent?.includes("Journal")))).click();
  await press("See the cost");
  await until(() => $(".learn-notes")?.textContent?.includes("The text of 1 note goes to"));
  expect(bodies).toHaveLength(0);
  await press("Learn from them");
  await until(() => $(".learn-notes")?.textContent?.includes("1 new entry"));
  expect(JSON.stringify(bodies)).toContain("The harbour was quiet.");
  expect(JSON.stringify(bodies)).not.toContain("Secret plan");
});

test("a locked memory says so at the message box, and one press leads to the passphrase", async () => {
  await prepare();
  await dropKept();
  saveSettings({ memory: { use: true, learn: false, since: 0 } });
  await openApp({ remote });
  const button = await until(() => control("Memory is locked", $(".composer")!));
  await ask("Where does Marlin lie in winter?");
  expect(JSON.stringify(bodies)).not.toContain("A 1978 sloop.");
  await act(async () => button.click());
  const field = await until(() => $<HTMLTextAreaElement>(".memory-view textarea"));
  await type(field, "a fine passphrase");
  await act(async () => field.form!.requestSubmit());
  await until(() => $(".memory-view")!.textContent!.includes("2 entries"));
  expect(control("Memory is locked", $(".composer")!)).toBeFalsy();
});
