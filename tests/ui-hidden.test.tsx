// @vitest-environment jsdom
/** Chats that are kept out of sight: gone from everywhere until somebody shows who they are. */

import "fake-indexeddb/auto";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getChat, putChat, type StoredChat } from "@/lib/chats";
import { makeLock } from "@/lib/lock";
import { keepOpen, keepPasskeyHere } from "@/lib/lock-store";
import { LockedItems } from "@/lib/locked-items";
import { listReports } from "@/lib/reports";
import { fakePasskeys } from "./fake-passkeys";
import { FakeRemote } from "./fake-remote";
import { sse, stubBrowser, stubOpenRouter, until } from "./helpers";
import { answers, front, report, wait } from "./thorough-kit";
import { $, $$, ask, closeApp, control, eventually, key, MODELS, openApp, press, resetApp, type } from "./ui-app";

const WORDS = "a fine passphrase";
let remote: FakeRemote;
let bodies: any[];
const now = Date.now();
const message = (id: string, text: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text }] });
const chat = (id: string, title: string, over: Partial<StoredChat> = {}): StoredChat => ({ id, title, titleCustom: true, model: "maker/steady", vaultLabel: "Fjord notes", createdAt: now - 1000, updatedAt: now - 1000, messages: [message(`q-${id}`, `About ${title}`)], ...over });
const side = () => $(".sidebar")!;
const rows = () => [...side().querySelectorAll(".lib-row .lib-title")].map((r) => r.textContent);
const dialog = () => $("[role=dialog]");
async function unhide(words = WORDS) {
  await press(/^Hidden/, side());
  await proveIt(words);
}
async function proveIt(words = WORDS) {
  const field = await until(() => dialog()?.querySelector<HTMLTextAreaElement>("textarea"));
  type(field, words);
  await press("Open", dialog()!);
}
const open = (opts: Parameters<typeof openApp>[0] = {}) => openApp({ remote, props: { pref: "maker/steady" }, ...opts });

beforeEach(async () => {
  await resetApp();
  bodies = stubOpenRouter(MODELS, () => sse("Four berths."));
  remote = new FakeRemote();
  const { saved, key } = await makeLock(WORDS, 100_000);
  await new LockedItems(remote, "lock").save("key", JSON.stringify(saved));
  await keepOpen(key, "ada", saved.salt, 60);
  await keepPasskeyHere(null);
});
afterEach(async () => {
  await closeApp();
  vi.useRealTimers();
  stubBrowser();
  Reflect.deleteProperty(navigator, "credentials");
  vi.unstubAllGlobals();
});

test("a hidden chat leaves the list, and is in the folder once the passphrase was given", async () => {
  await putChat(chat("a", "Harbour plans"));
  await putChat(chat("b", "Doctor visit"));
  await open();
  await until(() => rows().includes("Doctor visit"));
  await press("Hide Doctor visit");
  await until(() => !rows().includes("Doctor visit"));
  expect(rows()).toEqual(["Harbour plans", "Hidden"]);
  expect(side().textContent).toContain("Your chat is in here now");
  expect((await getChat("b"))!.hidden).toBe(true);

  await unhide("a wrong passphrase");
  await until(() => dialog()?.textContent?.includes("That passphrase isn’t right."));
  expect(document.body.textContent).not.toContain("Doctor visit");
  await proveIt();
  await until(() => rows().includes("Doctor visit"));
  expect(rows()).toEqual(["Doctor visit"]);
  await press("Show Doctor visit in all chats again");
  await until(() => !rows().includes("Doctor visit"));
  await press("All chats");
  await until(() => rows().includes("Harbour plans"));
  expect(rows()).toContain("Doctor visit");
});

test("nothing names it while the folder is closed: not the search, the menu, the links, the start page or the reports", async () => {
  const thorough = { id: "a1", role: "assistant", parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "old" } }] } as any;
  await putChat(chat("a", "Harbour plans"));
  await putChat(chat("b", "Doctor visit", { hidden: true, messages: [message("q", "About the doctor"), thorough] }));
  await open({ prepare: ({ analysis }) => void analysis.put(report({ title: "Doctor report" })) });
  await until(() => rows().includes("Harbour plans"));
  const names = () => /Doctor (visit|report)|About the doctor/.test(document.body.textContent!);
  expect(names()).toBe(false);
  const search = side().querySelector<HTMLInputElement>("input[type=search]")!;
  type(search, "Doctor");
  await wait(200);
  expect(side().querySelector(".lib-row")).toBeNull();
  type(search, "");
  await press(/^Reports/, side());
  await wait(50);
  expect(names()).toBe(false);
  key("k", { metaKey: true });
  const menu = await until(() => dialog()?.querySelector("input"));
  type(menu, "Doctor");
  await wait(200);
  expect(names()).toBe(false);
  key("Escape");
  const box = front().querySelector<HTMLTextAreaElement>(".composer textarea")!;
  type(box, "@Doctor");
  await wait(300);
  expect(names()).toBe(false);
  type(box, "");

  // and all of it is there once the folder is open
  await press(/^Chats/, side());
  await unhide();
  await until(() => rows().includes("Doctor visit"));
  type(side().querySelector<HTMLInputElement>("input[type=search]")!, "Doctor");
  await until(() => side().textContent!.includes("Doctor visit"));
});

test("closing the folder takes the hidden chat off the screen", async () => {
  await putChat(chat("b", "Doctor visit", { hidden: true }));
  await open();
  await until(() => rows().includes("Hidden"));
  await unhide();
  await press(/^Doctor visit/, side());
  await until(() => front().textContent!.includes("About Doctor visit"));
  await press("All chats");
  await until(() => front()?.querySelector(".starter"));
  expect(front().textContent).not.toContain("Doctor visit");
  await until(() => !document.body.textContent!.includes("Doctor visit")); // nothing of it stays in the page
});

test("locking askvault closes the folder, and so does being away for a while", async () => {
  await putChat(chat("b", "Doctor visit", { hidden: true }));
  await open();
  await until(() => rows().includes("Hidden"));
  await unhide();
  await until(() => rows().includes("Doctor visit"));
  const seen = vi.spyOn(document, "visibilityState", "get");
  const look = (is: "hidden" | "visible", at: number) => {
    vi.useFakeTimers({ toFake: ["Date"], now: at });
    seen.mockReturnValue(is);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
  };
  look("hidden", now);
  look("visible", now + 60_000);
  await wait(50);
  expect(rows()).toContain("Doctor visit"); // a minute is fine
  look("hidden", now + 70_000);
  look("visible", now + 70_000 + 6 * 60_000);
  await until(() => !rows().includes("Doctor visit"));
  vi.useRealTimers();
  seen.mockRestore();
  await unhide();
  await until(() => rows().includes("Doctor visit"));
  await press("Lock askvault");
  await until(() => !rows().includes("Doctor visit"));
});

test("hiding the chat in front puts a new one there", async () => {
  await open();
  await ask("Where are the pills?");
  await until(() => answers() === 1);
  await until(() => side().querySelector(".lib-actions button[aria-label^='Hide ']"));
  await press(/^Hide /, side());
  await until(() => front()?.querySelector(".starter"));
  expect(front().textContent).not.toContain("Where are the pills?");
});

test("a chat can be hidden from its first question on, and a new one outside isn't", async () => {
  await open();
  await until(() => rows().includes("Hidden"));
  await unhide();
  await press("New hidden chat");
  await ask("Where are the pills?");
  await until(() => answers() === 1);
  const saved = await eventually(async () => (await import("@/lib/chats")).listChats().then((all) => all[0]));
  expect(saved.hidden).toBe(true);
  await until(() => rows().length === 1);
  await press("All chats");
  await until(() => front()?.querySelector(".starter"));
  expect(rows()).toEqual(["Hidden"]);
  await ask("Where does Marlin lie?");
  await until(() => answers() === 1);
  const all = await eventually(async () => (await import("@/lib/chats")).listChats().then((list) => (list.length === 2 ? list : null)));
  expect(all.map((c) => !!c.hidden).sort()).toEqual([false, true]);
});

test("a new hidden chat without a question isn't used for one outside", async () => {
  await open();
  await until(() => rows().includes("Hidden"));
  await unhide();
  await press("New hidden chat");
  await press("New chat");
  await ask("Where does Marlin lie?");
  await until(() => answers() === 1);
  const saved = await eventually(async () => (await import("@/lib/chats")).listChats().then((all) => all[0]));
  expect(saved.hidden).toBeUndefined();
});

test("a fingerprint opens the folder too, and is asked for at once", async () => {
  const device = fakePasskeys();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const { Safe } = await import("@/lib/safe");
  const safe = new Safe(remote, "ada");
  await safe.look();
  await safe.addPasskey(WORDS);
  await putChat(chat("b", "Doctor visit", { hidden: true }));
  await open();
  await until(() => rows().includes("Hidden"));
  await press(/^Hidden/, side());
  await until(() => rows().includes("Doctor visit"));
  expect(device.asked).toBe(1);
});

test("deleting a hidden chat deletes its own report, so that it doesn't turn up in the list", async () => {
  const thorough = { id: "a1", role: "assistant", parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "old" } }] } as any;
  await putChat(chat("b", "Doctor visit", { hidden: true, messages: [message("q", "About the doctor"), thorough] }));
  const { workspace } = await open({ prepare: ({ analysis }) => void analysis.put(report({ title: "Doctor report" })) });
  await until(() => rows().includes("Hidden"));
  await unhide();
  await press("Delete chat Doctor visit");
  await press("Delete with its report?");
  await eventually(async () => !(await workspace.analysis.list()).length);
  await until(() => side().textContent!.includes("Nothing hidden yet"));
  await press("All chats");
  await press(/^Reports/, side());
  await wait(50);
  expect(document.body.textContent).not.toContain("Doctor report");
  expect(await listReports()).toEqual([]);
});

test("the menu opens the folder as well, and hides the chat in front", async () => {
  await putChat(chat("a", "Harbour plans"));
  await open();
  await press(/^Harbour plans/, side());
  await until(() => front().textContent!.includes("About Harbour plans"));
  key("k", { metaKey: true });
  await press(/^Hide this chat/, await until(dialog));
  await until(() => !rows().includes("Harbour plans"));
  key("k", { metaKey: true });
  await press(/^Open hidden chats/, await until(dialog));
  await proveIt();
  await until(() => rows().includes("Harbour plans"));
  expect($$("[role=dialog]")).toHaveLength(0);
});
