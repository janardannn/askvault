// @vitest-environment jsdom
/** The switch that hides every price in chats: nothing says what anything costs, and all else goes on as before. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { aboutChat } from "@/lib/about-app";
import { DEFAULT_SETTINGS, getSettings, saveSettings } from "@/lib/settings";
import { startDesk } from "./fake-server";
import { found } from "./fake-chat";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { card, choose, front, plan } from "./thorough-kit";
import { $, $$, ask, closeApp, control, key, openApp, press, resetApp, toolCall, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const MODELS = [freeModel("maker/steady", "Maker: Steady", { pricing: { prompt: "0.0000004", completion: "0.0000012" } }), freeModel("maker/gratis:free", "Maker: Gratis (free)")];
const paid = (text: string, cost: number, prompt_tokens = 2100) => sse(text, { usage: { prompt_tokens, completion_tokens: 50, total_tokens: prompt_tokens + 50, cost } });
let chat: (body: any) => Response;

beforeEach(async () => {
  await resetApp();
  chat = () => paid("Four berths.", 0.002);
  stubOpenRouter(MODELS, (body: any) => (body.input ? Response.json(found()) : chat(body)));
});
afterEach(async () => {
  watching?.disconnect();
  await closeApp();
  vi.unstubAllGlobals();
});

/** Everything about money that a person could see, point at or hear, at any moment from now on. */
let watching: MutationObserver | null = null;
const MONEY = /\$\s?\d|\bprices?\b|\bcosts?\b|\bfree\b|\bspent\b/i;
function watch(): () => string[] {
  const seen = new Set<string>();
  const look = () => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n: Node | null = walk.currentNode; (n = walk.nextNode()); ) {
      const el = (n instanceof HTMLElement ? n : n.parentElement)!;
      if (el.closest(".settings, .start, .switcher-menu, .bubble-user")) continue; // the menu has a test of its own
      const words = n instanceof HTMLElement ? [n.title, n.getAttribute("aria-label") ?? ""] : [n.textContent ?? ""];
      for (const w of words) if (MONEY.test(w)) seen.add(w);
    }
  };
  watching = new MutationObserver(look);
  watching.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  look();
  return () => (look(), [...seen]);
}
const size = () => front().querySelector(".send-size-text")?.textContent;
const under = () => [...front().querySelectorAll<HTMLElement>(".row-user")].at(-1)?.querySelector<HTMLElement>(".question-cost");
const open = (opts: Parameters<typeof openApp>[0] = {}) => openApp(Object.assign(opts, { props: { pref: "maker/steady" } }));
const box = () => front().querySelector<HTMLTextAreaElement>(".composer textarea")!;

/** Asks with the web on, looks at what is sent and what it took, and at an offer to read everything. */
async function throughAChat() {
  await press("Web", front());
  type(box(), "How many berths?");
  await until(size);
  front().querySelector<HTMLElement>(".send-size")!.click();
  await until(() => $(".preview-dialog"));
  key("Escape", {}, document.body);
  await until(() => !$(".preview-dialog"));
  chat = (body) => (body.messages.at(-1).role === "tool" ? sse("Four berths.", { usage: { prompt_tokens: 3100, completion_tokens: 50, total_tokens: 3150, cost: 0.002, prompt_tokens_details: { cached_tokens: 2000 } } }) : toolCall("search_web", { query: "berths" }, { usage: { prompt_tokens: 2300, completion_tokens: 20, total_tokens: 2320, cost: 0.001 } }));
  key("Enter", {}, box());
  await until(() => front().querySelector(".msg-foot") && under()?.textContent?.startsWith("Sent"));
  expect(front().querySelector(".foot-meta")!.textContent).toContain("% reused"); // that one says why it is good
  under()!.click();
  await until(() => $(".preview-dialog tfoot"));
  key("Escape", {}, document.body);
  await until(() => !$(".preview-dialog"));
  chat = (body) => (body.messages.at(-1).role === "tool" ? paid("Some of it.", 0.002) : toolCall("suggest_thorough", { question: "Every berth?", why: "Six notes mention it." }));
  await ask("And before?");
  await until(() => $(".ask-card"));
}
/** Plans a reading that takes more than expected, goes on with it, and opens the report wide. */
async function throughThorough() {
  const run = { overspend: true };
  await open(run);
  const money = watch();
  await plan();
  await choose();
  await until(() => $(".to-read-foot"));
  await press("Start reading", card());
  await until(() => $(".run-over-budget"));
  run.overspend = false; // only once
  await press("Continue anyway");
  await press(/^Yes, read/, await until(() => $(".agree")));
  await until(() => $(".coverage"));
  await press("Run again", card());
  await press("Not now", await until(() => $(".agree")));
  await press("Read wide", card());
  await until(() => $(".wide .lib-meta"));
  return money();
}

test("with prices hidden, no part of a chat ever says what something costs", async () => {
  saveSettings({ prices: false });
  await open();
  const money = watch();
  await throughAChat();
  expect(money()).toEqual([]);
});

test("nor does any part of Thorough, which still stops when it goes over", async () => {
  saveSettings({ prices: false });
  expect(await throughThorough()).toEqual([]);
});

test("with prices shown, the same steps do say it, all along the way", async () => {
  await open();
  const money = watch();
  await throughAChat();
  const inChat = money().join("\n");
  for (const part of [/tokens, about \$|^about \$/m, /All of it|, about \$/, /each time, at most/, /in all/, /What this question cost/, /from the step before, and cost less/, /This chat has cost/, /see the cost/, /notes and the cost first/]) expect(inChat).toMatch(part);
  watching!.disconnect();
  await closeApp();
  await resetApp();
  const inThorough = (await throughThorough()).join("\n");
  for (const part of [/^Cost$/m, /notes, (about|under) \$/, /to read, (about|under) \$/, /Cost so far/, /The estimate was/, /tokens, (about|under) |, (about|under) \$/, /You see what it costs first/, /quotes?, (under )?\$/]) expect(inThorough).toMatch(part);
});

test("the tokens stay, before and after sending, and open what they are made of", async () => {
  saveSettings({ prices: false });
  await open();
  type(box(), "How many berths?");
  expect(await until(size)).toMatch(/^[\d.]+k tokens$/);
  expect(front().querySelector(".send-size.priced")).toBeNull(); // which would only show the price where there is little room
  key("Enter", {}, box());
  await until(() => under()?.textContent === "Sent 2.1k tokens");
  expect($(".topbar .cost")).toBeNull();
  under()!.click();
  const dialog = await until(() => $(".preview-dialog"));
  expect(dialog.querySelector("h2")!.textContent).toBe("What this question used");
  expect([...dialog.querySelectorAll("thead th")].map((t) => t.textContent)).toEqual(["Part", "Tokens"]);
  expect(dialog.querySelectorAll("tfoot tr > *")).toHaveLength(2);
});

test("a question without an answer says the tokens that were used", async () => {
  saveSettings({ prices: false });
  chat = () => paid("", 0.002);
  await open();
  await ask("Hello?");
  await until(() => /^[\d.]+k tokens, without an answer$/.test(under()?.textContent ?? ""));
});

test("the list of models only says which are free", async () => {
  saveSettings({ prices: false });
  await open();
  $(".topbar .switcher-trigger")!.click();
  const menu = await until(() => $(".switcher-menu"));
  expect(menu.textContent).toContain("Steady");
  expect(menu.textContent).not.toMatch(/\$|per million/);
  expect($$(".switcher-menu .si-cost").map((c) => c.textContent)).toEqual(["free", "free"]); // “Best free”, and the one that is
  saveSettings({ prices: true });
  await until(() => /\$/.test(menu.textContent!) && /Prices are per million tokens/.test(menu.textContent!));
});

test("the switch is the first thing the gear leads to, counts at once and is kept. Settings goes on showing prices", async () => {
  await open();
  expect($(".topbar .cost")).toBeTruthy();
  await press("Settings");
  const body = await until(() => $(".settings-body"));
  expect(body.querySelector("h3")!.textContent).toBe("Models");
  await press("Show prices in chats", body);
  expect(getSettings().prices).toBe(false);
  await until(() => !$(".topbar .cost"));
  expect(body.textContent).toContain("Chats only show tokens");
  body.querySelector<HTMLElement>(".switcher-trigger")!.click();
  expect((await until(() => $(".settings-body .switcher-menu"))).textContent).toMatch(/\$/);
  await press("Show prices in chats", body);
  await until(() => $(".topbar .cost"));
  expect(getSettings().prices).toBe(true);
});

test("prices show for everybody who never touched the switch, and the assistant knows about it", async () => {
  expect(getSettings().prices).toBe(true);
  await startDesk();
  expect(getSettings().prices).toBe(true);
  const about = (prices: boolean) => aboutChat({ model: "maker/steady", chosenBy: "the user, for all chats", effort: { asked: "usual", own: false }, settings: { ...DEFAULT_SETTINGS, prices }, vaultId: "v", status: { state: "idle", notes: 1, sections: 1, embedded: 0, updatedAt: 1, failed: [] }, messages: [] }).settings.pricesInChats;
  expect(about(true)).toBe("shown");
  expect(about(false)).toContain("only when they ask");
});
