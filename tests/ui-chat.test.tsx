// @vitest-environment jsdom
import "fake-indexeddb/auto";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect, test } from "vitest";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, eventually, MODELS, openApp, press, resetApp, toolCall, type } from "./ui-app";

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
  expect((searches()[1].args[1] as { filters: { folder?: string } }).filters.folder).toBeUndefined();
  expect(JSON.stringify(bodies.at(-1).messages[0])).not.toContain("limited this chat");
});

test("changed notes are looked for before each question", async () => {
  searching("booking", "Done.");
  const { engine } = await openApp();
  const before = engine.named("sync").length;
  await ask("what about booking?");
  expect(engine.named("sync").length).toBe(before + 1);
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
  searching("SQLite autumn", `See ${HARBOUR}:17 and Ideas/blog.md.`);
  await openApp();
  await ask("why sqlite?");
  const link = await until(() => $(".md .note-link"));
  expect(link.getAttribute("href")).toBeNull();
  link.click();
  await until(() => $(".preview-where")?.textContent === "Line 17");
  expect(control("Open in Obsidian")!.getAttribute("href")).toBe(
    `obsidian://open?vault=${encodeURIComponent("Fjord notes")}&file=${encodeURIComponent(HARBOUR)}`,
  );
  // "log.md" is a note too, but it isn't the one inside "blog.md"
  expect($$(".row-assistant .note-link").map((a) => a.textContent)).toEqual([`${HARBOUR}:17`, "Ideas/blog.md"]);
});

const old: StoredChat = {
  id: "old", title: "An old chat", model: "gone/model", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1,
  messages: [
    { id: "u1", role: "user", parts: [{ type: "text", text: "where is docker?" }] },
    {
      id: "a1", role: "assistant",
      parts: [
        { type: "tool-search_vault", toolCallId: "t1", state: "output-available", input: { query: "docker" }, output: [{ path: "Reference/Docker/Image size.md", matches: [{ line: 7, text: "Multi-stage builds" }] }] },
        { type: "tool-list_notes", toolCallId: "t2", state: "output-available", input: {}, output: [{ path: "Inbox.md" }, { path: "Ideas/log.md" }] },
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
