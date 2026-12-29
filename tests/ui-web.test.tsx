// @vitest-environment jsdom
/** Web search, the cost before sending and the retries, the way a person meets them. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { listChats } from "@/lib/chats";
import { found } from "./fake-chat";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, eventually, key, openApp, press, resetApp, toolCall, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const MODELS = [freeModel("maker/steady", "Maker: Steady", { pricing: { prompt: "0.0000004", completion: "0.0000012" } }), freeModel("maker/gratis:free", "Maker: Gratis (free)")];
const LINKED = "High tide is at 6:12 ([Tide tables](https://tides.example/kochi)).";
let bodies: any[];
let chat: (body: any) => Response | Promise<Response>;
beforeEach(async () => {
  await resetApp();
  vi.useRealTimers();
  chat = (body) => (body.messages.at(-1).role === "tool" || !body.tools.some((t: any) => t.function.name === "search_web") ? sse(LINKED) : toolCall("search_web", { query: "kochi tides" }));
  bodies = stubOpenRouter(MODELS, (body) => (body.input ? Response.json(found()) : chat(body)));
});
afterEach(closeApp);

const open = (props: object = {}) => openApp({ props: { pref: "maker/steady", ...props } });
const composer = () => $(".view:not([hidden]) .composer")!;
const box = () => composer().querySelector("textarea")!;
const web = () => [...composer().querySelectorAll("button")].find((b) => b.textContent === "Web");
const isOn = () => web()?.getAttribute("aria-pressed") === "true";
const answers = () => $$(".view:not([hidden]) .row-assistant .md").length;
const searches = () => bodies.filter((b) => b.input);
const size = () => $(".view:not([hidden]) .send-size-text")?.textContent;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the web is off until it is turned on, and then every search and page can be seen", async () => {
  await open();
  expect(isOn()).toBe(false);
  expect(composer().textContent).not.toContain("Web search is on");
  web()!.click();
  await until(isOn);
  expect(composer().textContent).toContain("They go to OpenRouter and Exa");
  await ask("When is high tide?");
  await until(() => $(".web-pages"));
  expect(searches().map((b) => b.input)).toEqual(["kochi tides"]);
  expect($(".row-user .pieces")!.textContent).toContain("Web search on");
  const link = $<HTMLAnchorElement>(".web-pages a")!;
  expect(link).toMatchObject({ href: "https://tides.example/kochi", target: "_blank", rel: "noopener noreferrer" });
  expect($(".web-pages")!.textContent).toContain("From the web");
  await press(/searched the web/i);
  await until(() => $$(".step, .steps li, .tool-steps").some((s) => s.textContent!.includes("“kochi tides”")));

  // it stays on for the next question, and off means off
  expect(isOn()).toBe(true);
  web()!.click();
  await until(() => !isOn());
  await ask("And the notes?");
  await until(() => answers() === 2);
  expect(searches()).toHaveLength(1);
});

test("an answer that runs out of searches says so plainly, and leads to where that can be changed", async () => {
  let n = 0;
  chat = () => (n++ < 6 ? toolCall("search_web", { query: `tides ${n}` }) : sse(LINKED));
  await open();
  web()!.click();
  await until(isOn);
  expect(composer().textContent).toContain("at most 5 times for one answer");
  await ask("Compare the tides of six harbours");
  await until(() => $(".web-pages") && !control("Stop"));
  expect(searches()).toHaveLength(5);
  const steps = $(".steps")!;
  expect(steps.textContent).toMatch(/searched the web 5 times, reached the web search limit/i);
  expect(steps.textContent).not.toMatch(/failed|Couldn’t finish/);
  await press(/reached the web search limit/i);
  await until(() => $(".steps-note"));
  expect(steps.textContent).toContain("Didn’t search the web for “tides 6”");
  expect($(".steps-note")!.textContent).toContain("One answer can search the web 5 times");
  await press("Change the limit");
  await until(() => document.body.textContent!.includes("Web searches per answer"));
});

test("a chat that is opened again has the switch as it was, and a new chat has it off", async () => {
  await open();
  web()!.click();
  await until(isOn);
  await ask("When is high tide?");
  await until(() => $(".web-pages"));
  await eventually(async () => (await listChats()).length === 1);
  await press("New chat");
  await until(() => !answers() && web() && !isOn());
  await press(/^When is high tide/);
  await until(() => answers() === 1 && isOn());
});

test("the switch is kept while the chat is out of sight, and an edit doesn't turn it off", async () => {
  await open();
  web()!.click();
  await until(isOn);
  await ask("When is high tide?");
  await until(() => $(".web-pages") && !control("Stop"));
  await eventually(async () => (await listChats()).length === 1);

  // the question that is edited had no web, and it is on by now
  web()!.click();
  await until(() => !isOn());
  await ask("And in the notes?");
  await until(() => answers() === 2 && !control("Stop"));
  web()!.click();
  await until(isOn);
  const edits = ($$(".view:not([hidden]) .row-user button") as HTMLButtonElement[]).filter((b) => /^Edit/.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
  edits.at(-1)!.click();
  await until(() => box().value === "And in the notes?");
  expect(isOn()).toBe(true);
  await press("Cancel", composer());
  await until(() => box().value === "");
  expect(isOn()).toBe(true);

  // changed with nothing in the box, while the last question had it off
  await press("New chat");
  await until(() => !answers() && web() && !isOn());
  web()!.click();
  await until(isOn);
  await press("New chat"); // on a chat that is new already, this starts it over
  await until(() => !isOn());
  await press(/^When is high tide/);
  await until(() => answers() === 2 && isOn());
});

test("a question from the start page uses the web when the switch is on", async () => {
  await open();
  web()!.click();
  await until(isOn);
  const starter = await until(() => $<HTMLButtonElement>(".view:not([hidden]) .starters button, .view:not([hidden]) .start button"));
  starter.click();
  await until(() => $(".web-pages"));
  expect(searches()).toHaveLength(1);
});

test("“Only use what I linked” turns the web off for that question", async () => {
  await open();
  web()!.click();
  await until(isOn);
  type(box(), "About [[harbour app");
  await until(() => $(".link-menu [role=option]"));
  key("Enter", {}, box());
  const only = await until(() => composer().querySelector<HTMLInputElement>(".composer-links input"));
  only.click();
  await until(() => web()!.disabled && !isOn());
  key("Enter", {}, box());
  await until(() => answers() === 1);
  expect(searches()).toHaveLength(0);
  expect($(".row-user .pieces")!.textContent).not.toContain("Web search on");
  await until(isOn); // that was for one question
});

test("Thorough has no web switch", async () => {
  await open();
  await press("Thorough", composer());
  await until(() => !web());
});

// ---- the cost before sending -----------------------------------------------------

test("the cost is there as soon as something is typed, and goes up with the chat", async () => {
  await open();
  expect(size()).toBeUndefined();
  type(box(), "Hello");
  expect(await until(size)).toMatch(/^1\.\dk tokens, about \$0\.000\d+$/);
  type(box(), "Hello ".repeat(4000));
  await until(() => /^[78]\.\dk tokens, about \$0\.003\d$/.test(size() ?? ""));
  type(box(), "");
  await until(() => !size());

  chat = () => sse("word ".repeat(8000));
  await ask("Go on.");
  await until(() => answers() === 1 && !control("Stop"));
  type(box(), "More");
  await until(() => /^1\d(\.\d)?k tokens/.test(size() ?? ""));
  $(".send-size")!.click();
  const dialog = await until(() => $(".preview-dialog"));
  const rows = [...dialog.querySelectorAll("tbody th")].map((r) => r.textContent);
  expect(rows).toEqual(["Your question", "This chat so far", "What askvault tells the model, and the tools it can use"]);
  expect(dialog.textContent).toContain("it is all sent again");
  expect(dialog.textContent).not.toContain("web search adds");
});

const paid = (text: string, cost: number, prompt_tokens = 2100) => sse(text, { usage: { prompt_tokens, completion_tokens: 50, total_tokens: prompt_tokens + 50, cost } });
const under = () => $$(".view:not([hidden]) .row-user").at(-1)!.querySelector(".question-cost");

test("what a question cost stays under it, first as an estimate and then as it was charged", async () => {
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  chat = async (body) => {
    if (body.messages.at(-1).role === "tool") return paid(LINKED, 0.002, 3100);
    await held;
    return toolCall("search_web", { query: "kochi tides" }, { usage: { prompt_tokens: 2300, completion_tokens: 20, total_tokens: 2320, cost: 0.001 } });
  };
  await open();
  web()!.click();
  await until(isOn);
  type(box(), "When is high tide?");
  const before = await until(size);
  const [, tokens, dollars] = /^(.*) tokens, about (.*)$/.exec(before!)!;
  key("Enter", {}, box());
  await until(under);
  expect(under()!.textContent).toBe(`About ${tokens} tokens, ${dollars}`);
  go();
  await until(() => $(".web-pages") && !control("Stop"));
  await until(() => under()?.textContent?.startsWith("Sent 2.3k tokens, $0.001"));
  expect($(".foot-meta .question-cost")!.textContent).toMatch(/^\$0\.011 in all$/);

  under()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const dialog = await until(() => $(".preview-dialog"));
  expect([...dialog.querySelectorAll("tbody th")].map((t) => t.textContent)).toEqual([
    "Sending your question, with everything that goes along",
    "Sending it again once, with what was looked up",
    "Writing the answer, thinking included",
    "1 web search",
  ]);
  expect([...dialog.querySelectorAll("tbody td:nth-child(2)")].map((t) => t.textContent)).toEqual(["2,300", "3,100", "70", ""]);
  expect(dialog.querySelector("tfoot")!.textContent).toContain("$0.011");
  key("Escape");

  // it is saved with the chat
  await eventually(async () => {
    const [saved] = await listChats();
    return (saved?.messages.at(-1) as any)?.metadata.usage.sent.tokens === 2300;
  });
});

test("a question that never got an answer says what was spent on it, and so does the chat", async () => {
  chat = () => paid("", 0.002);
  await open();
  await ask("Hello?");
  await until(() => /without an answer/.test(under()?.textContent ?? ""));
  expect(under()!.textContent).toBe("$0.006, without an answer"); // three tries
  expect($(".topbar .cost")!.textContent).toContain("$0.006");
  chat = () => paid("Hi.", 0.001);
  await press("Retry");
  await until(() => answers() === 1 && !control("Stop"));
  await until(() => $(".topbar .cost")!.textContent!.includes("$0.007"));
  expect($(".foot-meta .question-cost")!.textContent).toBe("$0.007 in all");
});

test("a request that failed for free leaves no price behind", async () => {
  chat = () => Response.json({ error: { code: 401, message: "No." } }, { status: 401 });
  await open();
  await ask("Hello?");
  await until(() => $(".msg-body-error"));
  expect(under()).toBeNull();
});

test("a free model says free, and a web search still costs something", async () => {
  await open({ pref: "maker/gratis:free" });
  web()!.click();
  type(box(), "Hello");
  await until(() => /tokens, free$/.test(size() ?? ""));
  $(".send-size")!.click();
  await until(() => $(".preview-dialog")?.textContent?.includes("also with a free model"));
});

// ---- when a model fails -------------------------------------------------------------

test("a failed answer is asked for again, and the chat says so while it waits", async () => {
  let n = 0;
  chat = () => (++n === 1 ? new Response("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>", { status: 502, headers: { "content-type": "text/html", "retry-after-ms": "250" } }) : sse("Here it is."));
  await open();
  await ask("analyze this writing of mine");
  await until(() => $(".msg-again"));
  expect($(".msg-again")!.textContent).toContain("asking it again (2 of 3)");
  await until(() => answers() === 1);
  expect($(".row-assistant .md")!.textContent).toBe("Here it is.");
  expect($(".msg-again")).toBeNull();
  expect(document.body.textContent).not.toContain("DOCTYPE");
});

test("stopping while it waits to ask again sends nothing more", async () => {
  chat = () => new Response("busy", { status: 503, headers: { "retry-after-ms": "600" } });
  await open();
  await ask("Hello?");
  await until(() => $(".msg-again"));
  await press(/^Stop/, composer());
  await until(() => !$(".msg-again"));
  const before = bodies.length;
  await wait(800);
  expect(bodies).toHaveLength(before);
});

test("HTML in an answer is formatted or left out, and nothing in it is loaded", async () => {
  chat = () => sse('<div class="card"><p>First<br>Second <b>bold</b></p></div>\n\n<img src="https://bad.example/x.png">\n\nUse `<div>` and Array<T>.');
  await open();
  await ask("Hi");
  const md = await until(() => $(".row-assistant .md"));
  await until(() => md.textContent!.includes("Array<T>"));
  expect(md.querySelector("img, .card, script")).toBeNull();
  expect(md.textContent).not.toMatch(/<\/?(p|b|br|div class)/);
  expect(md.querySelector("code")!.textContent).toBe("<div>");
});
