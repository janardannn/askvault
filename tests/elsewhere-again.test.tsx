// @vitest-environment jsdom
/** The same for what was linked once and is sent again: a chat about a report, an edited question, a second step of an answer. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Report } from "@/lib/analysis/types";
import { listChats, putChat, type StoredChat } from "@/lib/chats";
import { putReport } from "@/lib/reports";
import { leaveOut } from "@/lib/settings";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, eventually, key, openApp, press, resetApp, toolCall, type } from "./ui-app";

const PRICE = { pricing: { prompt: "0.0000004", completion: "0.0000012" } };
const SECRET = "the doctor said zebra";
const report = (vaultId?: string) =>
  ({
    id: "r1", title: "Health report", question: "How am I?", scope: { kind: "relevant" }, model: "maker/steady", vaultId, vaultLabel: "V", state: "done",
    notes: [{ path: "Private/Diary.md", hash: "h", status: "read", findings: [{ path: "Private/Diary.md", claim: "c", quote: SECRET, line: 1 }] }],
    droppedQuotes: 0, markdown: `- "${SECRET}" (Private/Diary.md:1)`, estimatedCost: 0, cost: 0, createdAt: 1, updatedAt: 1,
  }) as unknown as Report;

let bodies: { messages: any[] }[];
let reply: (n: number) => Response;
beforeEach(async () => {
  await resetApp();
  reply = () => sse("Done.");
  bodies = stubOpenRouter([freeModel("maker/steady", "Maker: Steady", PRICE)], () => reply(bodies.length)) as typeof bodies;
});
afterEach(closeApp);
const box = () => $<HTMLTextAreaElement>(".view:not([hidden]) .composer textarea")!;
const problems = () => $$(".view:not([hidden]) .composer-problems li").map((l) => l.textContent).join(" ");
const answers = () => $$(".view:not([hidden]) .row-assistant .md").length;
const isSent = (body: unknown = bodies) => JSON.stringify(body).includes("zebra");

async function link(name: string, search: string, rest = "and now?") {
  const option = () => $$(".link-menu [role=option]").find((o) => o.querySelector(".list-main")?.textContent?.startsWith(name));
  box().focus();
  type(box(), `@${search}`);
  await until(option);
  for (let i = 0; i < 20 && box().getAttribute("aria-activedescendant") !== option()!.id; i++) {
    key("ArrowDown", {}, box());
    await new Promise((r) => setTimeout(r, 5));
  }
  key("Enter", {}, box());
  await until(() => !$(".link-menu"));
  type(box(), `${box().value}${rest}`);
  key("Enter", {}, box());
}

test("link to link: a chat of this vault that quoted a report about the other vault", async () => {
  await putReport(report("other"));
  await openApp({ props: { pref: "maker/steady" }, prepare: ({ analysis }) => void analysis.put(report("other")) });
  reply = () => sse(`Your report says "${SECRET}" (Private/Diary.md:1).`);
  await link("Health report", "Heal", "what does it say");
  await until(() => answers() === 1);
  await eventually(async () => (await listChats())[0]?.messages.length === 2);
  const saved = (await listChats())[0];
  reply = () => sse("Done.");
  leaveOut("other", ["Private"]);
  // directly linking the report again is refused
  await press("New chat", $(".sidebar")!);
  await until(() => answers() === 0);
  await link("Health report", "Heal", " again");
  await until(problems);
  expect(bodies).toHaveLength(1);
  // the chat about it
  type(box(), "");
  await link(saved.title.slice(0, 10), "Health report", " summarise");
  await until(() => bodies.length === 2 || problems().includes("chat"));
  expect(isSent(bodies[1] ?? [])).toBe(false);
});

const other: StoredChat = {
  id: "c1", title: "Clinic", model: "maker/steady", vaultLabel: "V", createdAt: 1, updatedAt: 1,
  messages: [
    { id: "q", role: "user", metadata: { createdAt: "2026-12-01", vaultId: "other" }, parts: [{ type: "text", text: "what is this" }, { type: "data-attached", data: { kind: "note", title: "Diary", tokens: 9, path: "Private/Diary.md", startLine: 3, endLine: 4, text: SECRET } }] },
    { id: "a", role: "assistant", metadata: { createdAt: "2026-12-01", vaultId: "other" }, parts: [{ type: "text", text: "A visit." }] },
  ],
} as unknown as StoredChat;

test("editing: a selection from the other vault, whose folder is left out there", async () => {
  await putChat(other);
  leaveOut("other", ["Private"]);
  await openApp({ props: { pref: "maker/steady" }, notes: { "Private/Diary.md": { text: "# Diary\nPublic here", date: "2026-12-01" } } });
  await press(/^Clinic/, $(".sidebar")!);
  await until(() => answers() === 1);
  // going on is safe
  type(box(), "more");
  key("Enter", {}, box());
  await until(() => bodies.length === 1);
  await until(() => answers() === 2);
  expect(isSent(bodies[0])).toBe(false);
  await press("Edit", $(".row-user")!);
  await until(() => $(".composer-editing"));
  await new Promise((r) => setTimeout(r, 400));
  key("Enter", {}, box());
  await until(() => bodies.length === 2 || problems());
  expect(isSent(bodies[1] ?? [])).toBe(false);
});

test("mid answer: left out in the other vault between two steps", async () => {
  await putReport(report("other"));
  await openApp({ props: { pref: "maker/steady" }, prepare: ({ analysis }) => void analysis.put(report("other")) });
  reply = (n) => {
    if (n > 1) return sse("Done.");
    leaveOut("other", ["Private"]);
    return toolCall("search_notes", { query: "harbour" });
  };
  await link("Health report", "Heal", "what does it say");
  await until(() => bodies.length === 2);
  expect(isSent(bodies[0])).toBe(true);
  expect(isSent(bodies[1])).toBe(false);
});

test("a chat of this vault with an old answer that doesn't say its vault, and words typed while newer messages arrive", async () => {
  await putChat({ ...other, messages: [other.messages[0], { ...other.messages[1], metadata: undefined, parts: [{ type: "text", text: `"${SECRET}" (Private/Diary.md:1)` }] }] } as StoredChat);
  leaveOut("other", ["Private"]);
  await openApp({ props: { pref: "maker/steady" } });
  await link("Clinic", "Clinic", " and");
  await until(problems);
  expect(bodies).toHaveLength(0);
});

test("a report without a vaultId", async () => {
  leaveOut("other", ["Private"]);
  await putReport(report(undefined));
  await openApp({ props: { pref: "maker/steady" }, prepare: ({ analysis }) => void analysis.put(report(undefined)) });
  await link("Health report", "Heal", "what does it say");
  await until(problems);
  expect(bodies).toHaveLength(0);
});
