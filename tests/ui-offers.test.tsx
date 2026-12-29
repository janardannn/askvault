// @vitest-environment jsdom
/** The assistant's offers and questions, as they are shown and answered in the chat. */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stubBrowser, until } from "./helpers";
import { $, $$, ask, closeApp, control, openApp, press, resetApp, toolCall } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const back = { question: "Which berth do you mean?", choices: ["The one in Bergen", "The one in Oslo"] };
const says = (text: string) =>
  new Response(`data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
let calls: Response[];
let bodies: any[];

beforeEach(async () => {
  await resetApp();
  bodies = [];
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    if (!String(url?.url ?? url).includes("/chat/completions") || !calls.length) return rest(url, init);
    bodies.push(JSON.parse(init.body));
    return calls.shift()!;
  });
});
afterEach(async () => {
  await closeApp();
  stubBrowser();
});

test("an answer that is picked goes out as the next message, and stays visible as the one that was", async () => {
  calls = [toolCall("ask_back", back), says("It costs 1400 kroner.")];
  await openApp();
  await ask("What does the berth cost?");
  const choice = await until(() => control("The one in Oslo"));
  expect($(".ask-back")!.textContent).toContain("Which berth do you mean?");
  expect($(".steps")).toBeNull(); // it isn't something it looked up
  choice.click();
  await until(() => $$(".row-user").length === 2 && $$(".msg-foot").length === 2);
  expect($$(".bubble-user").at(-1)!.textContent).toBe("The one in Oslo");
  expect(JSON.stringify(bodies[1].messages.at(-1))).toContain("The one in Oslo");
  expect($(".choice.picked")!.textContent).toBe("The one in Oslo");
  expect($$(".choice").every((c) => (c as HTMLButtonElement).disabled)).toBe(true);
});

test("own words go into the message box", async () => {
  calls = [toolCall("ask_back", back)];
  await openApp();
  await ask("What does the berth cost?");
  await press("In my own words");
  expect(document.activeElement).toBe($(".view:not([hidden]) .composer textarea"));
});

test("an offer to read everything opens the notes to choose from, and nothing is read yet", async () => {
  calls = [toolCall("suggest_thorough", { question: "What did the berth cost over the years?", why: "Six notes mention the price." }), says("The search shows only some of it.")];
  const fake = await openApp({ notes: Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`Harbour/${i}.md`, { text: `# Berth ${i}\n\nThe berth costs ${i}00 now.`, date: `2026-0${i + 1}-02` }])) });
  await ask("What does the berth cost?");
  await until(() => $(".ask-card"));
  expect($(".ask-card")!.textContent).toContain("Six notes mention the price.");
  expect($(".ask-card")!.textContent).toContain("7 notes");
  expect(control("Go through all notes")).toBeUndefined(); // the offer says it better
  await press("Choose notes and see the cost");
  await until(() => $(".thorough-answer"));
  expect($$(".bubble-user").at(-1)!.textContent).toBe("What did the berth cost over the years?");
  expect($(".ask-card")).toBeNull();
  expect(await fake.workspace.analysis.list()).toHaveLength(0);
});
