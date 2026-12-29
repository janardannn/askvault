// @vitest-environment jsdom
/** Going from chat to chat: nothing typed, asked or answered may get lost on the way. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { attachedIn } from "@/lib/attach/send";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import type { NotePage } from "@/lib/engine/protocol";
import { comesFromElsewhere } from "./fake-server";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, eventually, MODELS, openApp, press, resetApp, type } from "./ui-app";

beforeEach(resetApp);
afterEach(closeApp);

const words = (role: "user" | "assistant", id: string, text: string) => ({ id, role, parts: [{ type: "text" as const, text }] });
const chat = (id: string, title: string, over: Partial<StoredChat> = {}): StoredChat => ({
  id, title, model: "nvidia/super:free", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1,
  messages: [words("user", `${id}-1`, `${title}?`), words("assistant", `${id}-2`, `About ${title}.`)], ...over,
});
const front = () => $(".view:not([hidden])")!;
const box = () => front().querySelector<HTMLTextAreaElement>(".composer textarea")!;
const chips = () => [...front().querySelectorAll(".link-row .chip-text")].map((x) => x.textContent);
const openChat = async (title: string) => {
  await press(new RegExp(`^${title}`), $(".sidebar")!);
  await until(() => front().textContent!.includes(`About ${title}.`));
};
const newChat = () => press("New chat", $(".sidebar")!);
/** Longer than a chat stays open after it was left. */
const settle = (ms = 700) => new Promise((r) => setTimeout(r, ms));

/** Notes can only be read once `go` is called, with an error when one is given. */
function slowNotes(engine: { readNote: (...args: never[]) => Promise<NotePage> }) {
  let go: (problem?: string) => void = () => {};
  const wait = new Promise<string | undefined>((r) => (go = r));
  const real = engine.readNote.bind(engine);
  vi.spyOn(engine, "readNote").mockImplementation(async (...args) => {
    const problem = await wait;
    if (problem) throw new Error(problem);
    return real(...args);
  });
  return (problem?: string) => go(problem);
}

test("a chat opens with everything that was saved, also when the list is behind", async () => {
  stubOpenRouter(MODELS, () => sse("And that too."));
  await putChat(chat("c1", "Berths"));
  await openApp();
  await until(() => control(/^Berths/, $(".sidebar")!));
  // what the end of an answer does, a moment before the list hears of it
  const more = [words("user", "c1-3", "who said so?"), words("assistant", "c1-4", "The board did.")];
  await putChat(chat("c1", "Berths", { updatedAt: 5, pref: "maker/steady", messages: [...chat("c1", "Berths").messages, ...more] }));

  await press(/^Berths/, $(".sidebar")!);
  await until(() => front().textContent!.includes("The board did."));
  await until(() => $(".switcher-own"));
  await ask("anything else?");
  const saved = await eventually(async () => (await listChats()).find((c) => c.messages.length === 6));
  expect(saved.messages.map((m) => m.id).slice(0, 4)).toEqual(["c1-1", "c1-2", "c1-3", "c1-4"]);
});

test("what is typed, linked and chosen stays with its chat", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat("c1", "Berths"));
  await putChat(chat("c2", "Tides"));
  await openApp();
  await openChat("Berths");
  type(box(), "compare [[Harbour app]] with");
  await until(() => chips().length === 1);
  await press(/^Only use what I linked/, front());
  await press(/^Notes \d/, $(".sidebar")!);
  await press(/^Health/, $(".sidebar")!); // a filter, for the same question
  await until(() => control("Remove Health", front()));
  await press(/^Chats/, $(".sidebar")!);

  await openChat("Tides");
  await settle();
  expect(box().value).toBe("");
  expect(chips()).toEqual([]);
  expect(control("Remove Health", front())).toBeUndefined();
  type(box(), "high or low?");

  await openChat("Berths");
  expect(box().value).toBe("compare [[Harbour app]] with");
  expect(chips()).toEqual(["Harbour app"]);
  expect(front().querySelector<HTMLInputElement>(".composer-links input")!.checked).toBe(true);
  expect(control("Remove Health", front())).toBeTruthy();
  await openChat("Tides");
  expect(box().value).toBe("high or low?");
});

test("a new chat that was left with something typed in it comes back, with its model", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat("c1", "Berths"));
  await openApp();
  await until(() => control(/^Berths/, $(".sidebar")!));
  $(".topbar .switcher-trigger")!.click();
  await press(/^Steady/, $(".topbar")!);
  await until(() => $(".switcher-own"));
  type(box(), "half a thought");
  await openChat("Berths");
  await settle();
  expect($(".switcher-own")).toBeNull();
  await newChat();
  await until(() => box().value === "half a thought");
  expect($(".switcher-own")).toBeTruthy();
  await newChat(); // asked for a new one while in it
  await until(() => box().value === "");
});

test("a sent question leaves nothing behind", async () => {
  stubOpenRouter(MODELS, () => sse("About it."));
  await putChat(chat("c1", "Berths"));
  await openApp();
  await ask("something new");
  await until(() => front().textContent!.includes("About it."));
  await openChat("Berths");
  await newChat();
  await until(() => front().querySelector(".start"));
  expect(box().value).toBe("");
  expect(await listChats()).toHaveLength(2);
});

test("a newer version of a chat from another device doesn't take what is typed with it", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat("c1", "Berths"));
  await openApp();
  await openChat("Berths");
  type(box(), "still writing");
  await comesFromElsewhere("chat", "c1", chat("c1", "Berths", { updatedAt: 9, messages: [...chat("c1", "Berths").messages, words("user", "c1-3", "from the phone")] }));
  await until(() => front().textContent!.includes("from the phone"));
  expect(box().value).toBe("still writing");
});

test("a question is sent in its own chat, also when another one is opened while its notes are read", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat("c1", "Berths"));
  await putChat(chat("c2", "Tides"));
  const { workspace } = await openApp();
  const go = slowNotes(workspace.engine);
  await openChat("Berths");
  await ask("sum up [[Harbour app]]");
  await until(() => control("Stop reading", front()));
  await openChat("Tides");
  await settle();
  expect(bodies).toHaveLength(0);
  go();
  const saved = await eventually(async () => (await listChats()).find((c) => c.id === "c1" && c.messages.length === 4));
  expect(saved.messages[2].parts[0]).toMatchObject({ text: "sum up [[Harbour app]]" });
  expect(attachedIn(saved.messages[2])).toMatchObject([{ kind: "note", title: "Harbour app" }]);
  expect(front().textContent).toContain("About Tides."); // nobody was taken away from what they were reading
  await openChat("Berths");
  expect(box().value).toBe("");
});

test("New chat doesn't call off a first question whose notes are still being read", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  const { workspace } = await openApp();
  const go = slowNotes(workspace.engine);
  await ask("sum up [[Harbour app]]");
  await until(() => control("Stop reading", front()));
  await settle(50); // nobody is faster than that
  await newChat();
  await until(() => box().value === "");
  await settle();
  go();
  await eventually(async () => (await listChats()).some((c) => c.messages.length === 2));
  expect(front().querySelector(".start")).toBeTruthy();
});

test("a question that couldn't be sent in another chat says so, and is still there", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat("c1", "Berths"));
  await putChat(chat("c2", "Tides"));
  const { workspace } = await openApp();
  const go = slowNotes(workspace.engine);
  await openChat("Berths");
  await ask("sum up [[Harbour app]]");
  await until(() => control("Stop reading", front()));
  await openChat("Tides");
  await settle();
  go("This note is gone.");
  const notice = await until(() => $$(".view:not([hidden]) .notice").find((n) => n.textContent!.includes("wasn’t sent")));
  expect(notice.textContent).toContain("Your question in “Berths” wasn’t sent");
  await press("Open that chat", notice);
  await until(() => front().textContent!.includes("About Berths."));
  expect(box().value).toBe("sum up [[Harbour app]]");
  expect(front().querySelector(".composer-problems")!.textContent).toContain("Nothing was sent");
  await until(() => !$$(".notice").some((n) => n.textContent!.includes("wasn’t sent")));
  expect(bodies).toHaveLength(0);
});

test("a deleted chat takes its unsent text with it", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(chat("c1", "Berths"));
  await openApp();
  await openChat("Berths");
  type(box(), "private words");
  await press("Delete chat Berths");
  await press("Delete?");
  await until(() => front().querySelector(".start"));
  await newChat();
  await settle();
  expect(box().value).toBe("");
});
