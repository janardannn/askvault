// @vitest-environment jsdom
/** What only works when the parts of the window pass things on to each other. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test } from "vitest";
import { findNotes } from "@/app/lib/find";
import type { Attached } from "@/lib/attach/types";
import { ATTACHED } from "@/lib/attach/types";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import type { NoteMeta } from "@/lib/engine/protocol";
import { addPrompt } from "@/lib/prompts";
import { leaveOut, saveSettings } from "@/lib/settings";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, eventually, key, MODELS, openApp, press, resetApp, toolCall, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
beforeEach(resetApp);
afterEach(closeApp);

const HARBOUR = "Projects/Harbour app/Harbour app.md";
const linked: Attached = { kind: "note", title: "Harbour app", path: HARBOUR, text: "Payments wait until spring.", tokens: 9, token: "[[Harbour app]]" };
const berths: StoredChat = {
  id: "c1", title: "Berths", model: "nvidia/super:free", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1,
  messages: [
    { id: "q", role: "user", metadata: { createdAt: "2026-12-01", vaultId: "fake" }, parts: [{ type: "text", text: "sum up [[Harbour app]]" }, { type: ATTACHED, data: linked }] as any },
    { id: "a", role: "assistant", parts: [{ type: "text", text: "Payments wait. You see the best matches, not everything." }] },
  ],
};
const front = () => $(".view:not([hidden])")!;
const box = () => front().querySelector<HTMLTextAreaElement>(".composer textarea")!;
const choose = async (name: RegExp) => {
  $(".topbar .switcher-trigger")!.click();
  await press(name, $(".topbar")!);
};

test("the assistant can look up what it is, which model it runs on and what this chat used", async () => {
  const bodies = stubOpenRouter(MODELS, (body) => (body.messages.at(-1).role === "tool" || body.messages.length < 4 ? sse("Done.") : toolCall("about_askvault", {})));
  const { workspace } = await openApp();
  leaveOut(workspace.vaultId, ["Private/Therapy"]);
  await ask("first");
  await until(() => $$(".view:not([hidden]) .row-assistant .msg-foot").length === 1);
  await choose(/^Steady/);
  await until(() => $(".switcher-own"));
  await ask("which model are you?");
  await until(() => $$(".view:not([hidden]) .row-assistant .msg-foot").length === 2);

  const system = (b: any) => JSON.stringify(b.messages[0]);
  expect(system(bodies[0])).toContain("this app is askvault");
  expect(system(bodies[0])).toContain("nvidia/super:free");
  expect(system(bodies[1])).toContain("Steady, made by Maker (maker/steady)");
  expect(system(bodies[2])).toBe(system(bodies[1]));

  const about = JSON.parse(bodies[2].messages.at(-1).content);
  expect(about.model).toMatchObject({ id: "maker/steady", chosenBy: "the user, for this chat only", alsoAnsweredHere: ["Super"] });
  expect(about.thisChat.answersSoFar).toBe(1); // not the one being written
  expect(about.notes).toMatchObject({ foldersLeftOut: 1 });
  expect(about.notes.total).toBeGreaterThan(5);
  const all = JSON.stringify(bodies);
  expect(all).not.toContain("sk-or-test");
  expect(all).not.toContain("Therapy");
  expect(front().textContent).toContain("Looked up how askvault is set up");
});

test("the side panel lists what was linked to the question", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(berths);
  await openApp();
  await press(/^Berths/, $(".sidebar")!);
  await press("Show side panel").catch(() => {});
  const group = await until(() => $("section[aria-label='Linked by you']"));
  expect(group.textContent).toContain("Harbour app");
});

test("going through all notes brings the links to the message box", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(berths);
  await openApp();
  await press(/^Berths/, $(".sidebar")!);
  await press("Go through all notes");
  await until(() => box().value === "sum up [[Harbour app]]");
  await until(() => front().querySelector(".link-row .chip-text")?.textContent === "Harbour app");
  expect(front().querySelector(".composer-scope")).toBeTruthy();
  await press("Find the notes to read", front());
  await until(() => front().querySelector(".plan-title")?.textContent === "1 note you linked");
});

test("a prompt gets the note that is open next to the chat, and the list leaves out the chat itself", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  addPrompt("Sum up", "Sum up {{note}} for me");
  await putChat(berths);
  await putChat({ ...berths, id: "c2", title: "Tides" });
  await openApp();
  await press(/^Berths/, $(".sidebar")!);
  await press(/^Notes \d/, $(".sidebar")!);
  await press("Show what is in Projects", $(".sidebar")!);
  await press("Show what is in Harbour app", $(".sidebar")!);
  await press(/^Offline sync/, $(".sidebar")!);
  await until(() => $(".side-panel")?.textContent?.includes("Offline sync"));
  type(box(), "/sum");
  await until(() => control(/^Sum up/, front()));
  key("Enter", {}, box());
  await until(() => box().value.startsWith("Sum up [[Offline sync]] for me"));

  type(box(), "@Tid");
  await until(() => control(/^Tides/, front()));
  type(box(), "@Ber");
  await new Promise((r) => setTimeout(r, 100));
  expect(control(/^Berths/, front())).toBeUndefined();
});

test("Advanced describes the model of the chat in front", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  saveSettings({});
  await openApp();
  await choose(/^Steady/);
  await until(() => $(".switcher-own"));
  await press("Settings");
  await press("Advanced", await until(() => $(".settings-nav")));
  await until(() => $(".settings-body")?.textContent?.includes("With Steady, that is about"));
  await press("Models", $(".settings-nav")!);
  await until(() => $(".settings-body h3")?.textContent === "Models");
  expect($(".settings-body .switcher-trigger")!.textContent).toContain("Best free");
});

test("pictures and PDFs are looked for again whenever the notes are", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  let times = 0;
  await openApp({ prepare: ({ workspace }) => void (workspace.files.refresh = () => void times++) });
  await until(() => times === 1);
  window.dispatchEvent(new Event("focus"));
  expect(times).toBe(2);
});

test("a name is found however its accents are stored", () => {
  const note = (path: string) => ({ path }) as NoteMeta;
  const stored = note("Home/Café.md".normalize("NFD"));
  expect(findNotes([stored], "café", 5)).toEqual([stored]);
  expect(findNotes([note("Home/Café.md")], "café".normalize("NFD"), 5)).toHaveLength(1);
});

test("a chat that isn't in the list yet is saved once", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await openApp();
  await ask("only once");
  await eventually(async () => (await listChats()).some((c) => c.messages.length === 2));
  expect(await listChats()).toHaveLength(1);
});
