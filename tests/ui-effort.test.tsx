// @vitest-environment jsdom
/** Choosing how long a model thinks, for all chats and for one. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test } from "vitest";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import { getSettings, saveSettings } from "@/lib/settings";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, eventually, openApp, press, resetApp } from "./ui-app";

beforeEach(resetApp);
afterEach(closeApp);

const PRICE = { pricing: { prompt: "0.0000004", completion: "0.0000012" } };
const MODELS = [
  freeModel("nvidia/super:free", "NVIDIA: Super (free)"),
  freeModel("maker/deep", "Maker: Deep", { ...PRICE, reasoning: { supported_efforts: ["xhigh", "high", "low"], default_effort: "low", mandatory: true } }),
  freeModel("maker/quick", "Maker: Quick", { ...PRICE, reasoning: { supported_efforts: ["high", "none"], default_effort: "none" } }),
];
const DEEP = { pref: "maker/deep" };
const button = () => $(".topbar .effort .switcher-trigger");
const items = () => $$(".effort-menu .si-main").map((i) => i.textContent);
const answers = () => $$(".view:not([hidden]) .row-assistant .msg-foot");
const stored = (over: Partial<StoredChat>): StoredChat => ({
  id: "c1", title: "Berths", model: "maker/deep", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1,
  messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "berths?" }] }], ...over,
});
async function choose(name: RegExp) {
  button()!.click();
  await press(name, await until(() => $(".effort-menu")));
}

test("the button shows the model's own levels, and isn't there for a model without any", async () => {
  stubOpenRouter(MODELS, () => sse("Done."));
  await openApp({ props: DEEP });
  expect(button()!.textContent).toContain("Usual effort");
  button()!.click();
  await until(() => $(".effort-menu"));
  expect(items()).toEqual(["Model decides", "Low", "High", "Extra high"]);
  expect($(".effort-menu")!.textContent).toContain("Usually Low");
  await press(/^Deep/, $(".topbar")!);
  await press(/^Super/, $(".topbar .switcher")!);
  await until(() => !button());
  expect($(".effort-menu")).toBeNull();
});

test("a level chosen at the top counts for that chat alone, is sent and is saved with it", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("Done."));
  await openApp({ props: DEEP });
  await choose(/^Extra high/);
  await until(() => button()!.textContent!.includes("Extra high effort, this chat only"));
  expect($(".effort-menu")).toBeNull();
  await ask("first");
  await until(() => answers().length === 1);
  expect(answers()[0].textContent).toContain("extra high effort");
  await eventually(async () => (await listChats())[0]?.effort === "xhigh");

  await press("New chat");
  await until(() => button()!.textContent!.includes("Usual"));
  await ask("in another chat");
  await until(() => bodies.length === 2);
  expect(bodies.map((b) => b.reasoning)).toEqual([{ effort: "xhigh" }, undefined]);
  expect(getSettings().effort).toBe("usual");

  await press(/^first/, $(".sidebar")!);
  await until(() => button()!.textContent!.includes("Extra high"));
});

test("a chat can go back to the choice for all chats, or give them its own", async () => {
  stubOpenRouter(MODELS, () => sse("Done."));
  await putChat(stored({ effort: "high" }));
  saveSettings({ effort: "low" });
  await openApp({ props: DEEP });
  expect(button()!.textContent).toContain("Low effort");
  await press(/^Berths/, $(".sidebar")!);
  await until(() => button()!.textContent!.includes("High effort, this chat only"));
  await choose(/^Use the one for all chats/);
  await until(() => button()!.textContent!.includes("Low effort") && !$(".effort-own"));
  await eventually(async () => (await listChats())[0].effort === undefined);

  await choose(/^High/);
  await until(() => $(".effort-own"));
  await choose(/^Use this for all chats/);
  await until(() => !$(".effort-own"));
  expect(button()!.textContent).toContain("High effort");
  expect(getSettings().effort).toBe("high");
  await eventually(async () => (await listChats())[0].effort === undefined);
});

test("another model gets its closest level, and the chat keeps the choice", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("Done."));
  await putChat(stored({ effort: "xhigh", pref: "maker/quick" }));
  await openApp();
  await press(/^Berths/, $(".sidebar")!);
  await until(() => button()?.textContent!.includes("High effort"));
  await ask("and now?");
  await until(() => bodies.length === 1);
  expect(bodies[0].reasoning).toEqual({ effort: "high" });
  await eventually(async () => (await listChats())[0].messages.length === 3);
  expect((await listChats())[0].effort).toBe("xhigh");
});

test("a choice for a chat without a question stays with what was typed there", async () => {
  stubOpenRouter(MODELS, () => sse("Done."));
  await putChat(stored({}));
  await openApp({ props: DEEP });
  await choose(/^High/);
  const box = await until(() => $<HTMLTextAreaElement>(".view:not([hidden]) .composer textarea"));
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "half a question");
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await press(/^Berths/, $(".sidebar")!);
  await until(() => button()!.textContent!.includes("Usual"));
  await press("New chat");
  await until(() => button()!.textContent!.includes("High effort, this chat only"));
});

test("the choice for all chats is in Settings, and says what it means for the model", async () => {
  stubOpenRouter(MODELS, () => sse("Done."));
  await openApp({ props: DEEP });
  await press("Settings");
  await press("Models", await until(() => $(".settings-nav")));
  const block = await until(() => $$(".settings-body .set-block").find((b) => b.textContent!.includes("Thinking effort")));
  expect(block.textContent).toContain("Deep decides by itself. Its usual level is Low.");
  await press("Medium", block);
  await until(() => block.textContent!.includes("Deep doesn’t have Medium, so it uses Low, its closest level."));
  expect(getSettings().effort).toBe("medium");
  expect(button()!.textContent).toContain("Low effort");
});

test("an answer that was cut off says so, and leads to the limit", async () => {
  const cut = (content: string) => () =>
    new Response(
      [{ index: 0, delta: { role: "assistant", content } }, { index: 0, delta: {}, finish_reason: "length" }].map((c) => `data: ${JSON.stringify({ id: "x", model: "m", choices: [c] })}\n\n`).join("") + "data: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } },
    );
  let next = cut("The berths are");
  stubOpenRouter(MODELS, () => next());
  saveSettings((s) => ({ chat: { ...s.chat, length: 4_000 } }));
  await openApp({ props: DEEP });
  await ask("berths?");
  const note = await until(() => $(".cut-short"));
  expect(note.textContent).toContain("This answer isn’t finished. It reached the limit you set");
  next = cut("");
  await ask("and prices?");
  await until(() => $$(".cut-short").length === 2);
  expect($$(".cut-short")[1].textContent).toContain("There was no room left for an answer.");
  await press("Change the limit", $$(".cut-short")[1]);
  await until(() => $(".settings-body h3")?.textContent === "Advanced");
});
