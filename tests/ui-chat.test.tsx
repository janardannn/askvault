// @vitest-environment jsdom
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import { allSaved, serverInUse } from "./fake-server";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, eventually, MODELS, openApp, press, resetApp, toolCall, type } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
beforeEach(resetApp);
afterEach(closeApp);

const HARBOUR = "Projects/Harbour app/Harbour app.md";
const answers = () => $$(".row-assistant .md");

/** Answers after looking something up, once for every question. */
function searching(query: string, text: string) {
  return stubOpenRouter(MODELS, (body) =>
    body.messages.at(-1).role === "tool" ? sse(text) : toolCall("search_notes", { query }),
  );
}

test("filters reach the agent's tools and instructions, and clear again", async () => {
  const bodies = searching("booking", "Done.");
  const { engine } = await openApp();

  await press(/^Notes \d/); // the sidebar tab, with its count
  await press(/^Projects/, $(".sidebar")!);
  expect((await until(() => $(".composer .chip"))).textContent).toContain("Projects");
  await ask("what about booking?");
  await until(() => answers().length === 1);
  const searches = () => engine.named("search").filter((c) => c.args[0] === "booking");
  expect(searches()[0].args[1]).toMatchObject({ filters: { folder: "Projects" } });
  expect(JSON.stringify(bodies[0].messages[0])).toContain("Projects");

  await press("Remove Projects");
  await until(() => !$(".composer .chip"));
  await ask("and everywhere?");
  await until(() => answers().length === 2);
  expect((searches()[1].args[1] as { filters: { folder?: string } }).filters.folder).toBeFalsy();
  expect(JSON.stringify(bodies.at(-1).messages[0])).not.toContain("limited this chat");
});

test("changed notes are looked for before each question", async () => {
  searching("booking", "Done.");
  const { engine } = await openApp();
  const before = engine.named("sync").length;
  await ask("what about booking?");
  expect(engine.named("sync").length).toBe(before + 1);
  await until(() => answers().length === 1); // or it would end in the middle of the next test
});

test("a source opens the note at the lines that were found", async () => {
  searching("SQLite autumn", `You chose SQLite, see ${HARBOUR}.`);
  await openApp();
  await ask("why sqlite?");
  await until(() => answers().length === 1);
  await until(() => $(".source-card"));
  const card = $$(".source-card").find((c) => c.querySelector(".source-title")!.getAttribute("title") === HARBOUR)!;
  expect(card.closest("section")!.getAttribute("aria-label")).toBe("Named in the answer");
  await press(/Decisions, lines 15 to 22/, card);

  await until(() => $(".preview-where")?.textContent === "Lines 15 to 22");
  const marked = (await until(() => $(".preview-body .hl, .preview-body .hl-line"))).textContent;
  expect(marked).toContain("Decisions");

  await press("Source", $(".preview-bar")!);
  const lines = await until(() => ($$(".source-lines li").length ? $$(".source-lines li") : null));
  const lit = lines.flatMap((l, i) => (l.className === "hl" ? [i + 1] : []));
  expect([lit[0], lit.at(-1)]).toEqual([15, 22]);
  expect(lines[14].textContent).toBe("## Decisions");
});

test("a note named in an answer opens here, and Obsidian is a separate step", async () => {
  searching("SQLite autumn", `You chose it for its size (${HARBOUR}:17, Ideas/blog.md).`);
  await openApp();
  await ask("why sqlite?");
  const link = await until(() => $(".md .note-mark"));
  expect(link.getAttribute("href")).toBeNull();
  link.click();
  await until(() => $(".preview-where")?.textContent === "Line 17");
  expect(control("Open in Obsidian")!.getAttribute("href")).toBe(
    `obsidian://open?vault=${encodeURIComponent("Fjord notes")}&file=${encodeURIComponent(HARBOUR)}`,
  );
  // "log.md" is a note too, but it isn't the one inside "blog.md"
  expect($$(".row-assistant .note-mark").map((a) => [a.textContent, a.getAttribute("aria-label")])).toEqual([["1", `Harbour app, ${HARBOUR}, line 17`], ["2", "blog, Ideas/blog.md"]]);
});

const old: StoredChat = {
  id: "old", title: "An old chat", model: "gone/model", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1,
  messages: [
    { id: "u1", role: "user", parts: [{ type: "text", text: "where is docker?" }] },
    {
      id: "a1", role: "assistant",
      parts: [
        { type: "tool-search_vault", toolCallId: "t1", state: "output-available", input: { query: "docker" }, output: [{ path: "Reference/Docker/Image size.md", matches: [{ line: 7, text: "Multi-stage builds" }] }] },
        { type: "tool-list_notes", toolCallId: "t2", state: "output-available", input: {}, output: [{ path: "Inbox.md" }, "Ideas/log.md"] },
        { type: "tool-read_note", toolCallId: "t3", state: "output-available", input: { path: "Inbox.md" }, output: { path: "Inbox.md", content: "x" } },
        { type: "text", text: "It is in Reference/Docker/Image size.md." },
      ],
    },
  ] as unknown as UIMessage[],
};

test("a chat saved by an earlier version still opens, shows its steps and continues", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("Still here."));
  await putChat(old);
  await openApp();
  await press(/^An old chat/, $(".sidebar")!);
  await until(() => answers().length === 1);
  $(".steps-head")!.click();
  const steps = await until(() => ($$(".step").length === 3 ? $$(".step") : null));
  expect(steps[0].textContent).toContain("docker");
  (steps[0].querySelector(".step-line") as HTMLElement).click();
  expect((await until(() => steps[0].querySelector(".found"))).textContent).toContain("Multi-stage builds");
  expect($(".source-card")!.textContent).toContain("Image size");

  await ask("go on");
  await until(() => answers().length === 2);
  expect(bodies.at(-1).messages.at(-1).content).toContain("go on");
  await eventually(async () => (await listChats()).find((c) => c.id === "old")!.messages.length === 4);
});

const footer = (usage: object) => ({
  ...old, id: "paid", title: "A paid chat",
  messages: [old.messages[0], { id: "a1", role: "assistant", metadata: { usage }, parts: [{ type: "text", text: "Here." }] }] as unknown as UIMessage[],
});
const footerOf = async (usage: object) => {
  await resetApp();
  stubOpenRouter(MODELS, () => sse("ok"));
  await putChat(footer(usage));
  await openApp();
  await press(/^A paid chat/, $(".sidebar")!);
  return until(() => $(".foot-meta"));
};

test("an answer says how much of its input was reused, next to what it cost", async () => {
  const line = await footerOf({ input: 13_500, output: 90, cost: 0.034, cached: 8400 });
  expect(line.textContent).toContain("$0.03462% reused"); // two parts, side by side
  expect([...line.querySelectorAll("span")].find((e) => e.textContent === "62% reused")!.title).toBe(
    "8,400 of 13,500 tokens were still held by the provider from the step before, and cost less.",
  );
  expect((await footerOf({ input: 13_500, output: 90, cost: 0.034 })).textContent).not.toContain("reused");
  const free = (await footerOf({ input: 13_500, output: 90, cost: 0, cached: 8400 })).textContent;
  expect(free).toContain("free");
  expect(free).not.toContain("reused");
});

test("a quote that isn't in what was read gets a warning that opens a list, and the answer stays as it is", async () => {
  const [real, made] = ["We picked SQLite on the device and sync later", "We will move the whole harbour to Lisbon"];
  const text = `You wrote "${real}" and "${made}" (${HARBOUR}).`;
  searching("SQLite autumn", text);
  await openApp();
  await ask("why sqlite?");
  const warning = await until(() => $<HTMLDetailsElement>("details.quote-check"));
  const summary = warning.querySelector("summary")!;
  expect(summary.textContent).toContain("1 quote isn't in the notes this answer read");
  expect(warning.open).toBe(false);
  summary.click();
  expect(warning.open).toBe(true);
  expect([...warning.querySelectorAll("li")].map((li) => li.textContent)).toEqual([`“${made}”`]);
  expect(answers()[0].textContent).toBe(text.replace(`(${HARBOUR})`, "1")); // the path is a small mark, and nothing else changes
  await until(() => $("[aria-live=polite]")?.textContent === "Answer ready. 1 quote isn't in the notes this answer read");
});

test("quotes that are in the notes get no warning, and none is given before the answer is finished", async () => {
  searching("SQLite autumn", `You wrote "We picked SQLite on the device and sync later" (${HARBOUR}).`);
  await openApp();
  await ask("why sqlite?");
  await until(() => $(".msg-foot"));
  await until(() => $("[aria-live=polite]")?.textContent === "Answer ready");
  expect($(".quote-check")).toBeNull();
});

test("leaving a chat while it is being answered doesn't cut the answer off", async () => {
  let finish = () => {};
  const wait = new Promise<void>((r) => (finish = r));
  stubOpenRouter(MODELS, async () => (await wait, sse("Here it is.")));
  await openApp();
  await ask("a slow one");
  await until(() => control("Stop the answer"));
  await press("New chat", $(".sidebar")!);
  await until(() => $(".view:not([hidden]) .start"));
  finish();
  const saved = await eventually(async () => (await listChats()).find((c) => c.messages.length === 2));
  expect(saved.title).toContain("a slow one");
});

/** An answer that arrives only when `finish` is called. Like Chrome's, the request ends when it is aborted. */
function slowly(answer: (body: any) => Response) {
  let finish = () => {};
  const wait = new Promise<void>((r) => (finish = r));
  const bodies = stubOpenRouter(MODELS, async (body) => (await wait, answer(body)));
  const request = globalThis.fetch;
  const stopped = vi.fn();
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    Promise.race([
      request(url, init),
      new Promise<never>((_, reject) =>
        init?.signal?.addEventListener("abort", () => {
          stopped();
          reject(new DOMException("Aborted", "AbortError"));
        }),
      ),
    ]),
  );
  return { bodies, finish, stopped };
}
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

test("deleting a chat stops its answer, and nothing brings it back", async () => {
  const { finish, stopped } = slowly(() => sse("Too late."));
  await openApp();
  await ask("a private question");
  await press("Delete chat a private question");
  await press("Delete?");
  await until(() => $(".view:not([hidden]) .start"));
  await until(() => stopped.mock.calls.length);
  finish();
  await settle();
  expect(await listChats()).toEqual([]);
  await allSaved();
  expect(serverInUse().ids("chat")).toEqual([]);
  expect($(".sidebar")!.textContent).not.toContain("a private question");
});

test("locking stops an answer that is still being written, and keeps the question", async () => {
  const { bodies, finish } = slowly((body) => (body.messages.at(-1).role === "tool" ? sse("Done.") : toolCall("search_notes", { query: "booking" })));
  const { engine } = await openApp();
  await ask("what about booking?");
  await eventually(async () => (await listChats()).length === 1);
  await until(() => bodies.length === 1);
  await closeApp();
  finish();
  await settle();
  expect(engine.named("search")).toHaveLength(0);
  expect(bodies).toHaveLength(1);
  expect((await listChats())[0].messages[0].parts).toMatchObject([{ text: "what about booking?" }]);
});

test("a filter belongs to its chat, and an answer keeps the one it was asked with", async () => {
  const { finish } = slowly((body) => (body.messages.at(-1).role === "tool" ? sse("Done.") : toolCall("search_notes", { query: "booking" })));
  const { engine } = await openApp();
  await press(/^Notes \d/);
  await press(/^Health/, $(".sidebar")!);
  await ask("what about booking?");
  await press("New chat", $(".sidebar")!);
  await until(() => $(".view:not([hidden]) .start"));
  expect($(".view:not([hidden]) .composer .chip")).toBeNull(); // the new chat starts without one
  await press(/^Work/, $(".sidebar")!);

  await press(/^Chats/);
  await press(/^what about booking/, $(".sidebar")!);
  await press("Remove Health"); // for the next question, not for the one being answered
  finish();
  const answer = await until(() => answers()[0]?.closest("article"));
  expect(engine.named("search").find((c) => c.args[0] === "booking")!.args[1]).toMatchObject({ filters: { folder: "Health" } });
  expect(answer.textContent).toContain("Only searched Health");
});

test("a saved chat says what each answer searched, and goes on with that filter", async () => {
  searching("booking", "Done.");
  await openApp();
  await press(/^Notes \d/);
  await press(/^Projects/, $(".sidebar")!);
  await ask("what about booking?");
  await until(() => answers().length === 1);
  await eventually(async () => (await listChats())[0]?.messages.length === 2);
  await closeApp();

  await openApp();
  await press(/^what about booking/, $(".sidebar")!);
  await until(() => $(".msg-scope")?.textContent?.includes("Projects"));
  expect($(".view:not([hidden]) .composer .chip")!.textContent).toContain("Projects");
});

test("a rejected key leads to the key settings", async () => {
  stubOpenRouter(MODELS, () => Response.json({ error: { message: "User not found." } }, { status: 401 }));
  await openApp();
  await ask("anything");
  await press("Open key settings", await until(() => $(".msg-body-error")));
  await until(() => $(".settings-body h3")?.textContent === "OpenRouter key");
});

test("text can be sent with Enter, and Shift+Enter stays in the box", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("ok"));
  await openApp();
  const box = $(".composer textarea")!;
  type(box, "one line");
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
  expect($(".row-user")).toBeNull();
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await until(() => answers().length === 1);
  expect(bodies).toHaveLength(1);
});
