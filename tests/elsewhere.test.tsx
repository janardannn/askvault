// @vitest-environment jsdom
/** Folders left out in one vault stay private when a chat or a report about it is used while another vault is open. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Report } from "@/lib/analysis/types";
import { putChat, type StoredChat } from "@/lib/chats";
import { putReport } from "@/lib/reports";
import { leaveOut } from "@/lib/settings";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, key, openApp, resetApp, type } from "./ui-app";

const PRICE = { pricing: { prompt: "0.0000004", completion: "0.0000012" } };
const SECRET = "the doctor said zebra";
const HERE = "fake"; // the vault that openApp opens
const report = (vaultId: string) =>
  ({
    id: "r1", title: "Health report", question: "How am I?", scope: { kind: "relevant" }, model: "maker/steady", vaultId, vaultLabel: "V", state: "done",
    notes: [{ path: "Private/Diary.md", hash: "h", status: "read", findings: [{ path: "Private/Diary.md", claim: "c", quote: SECRET, line: 1 }] }],
    droppedQuotes: 0, markdown: `- "${SECRET}" (Private/Diary.md:1)`, estimatedCost: 0, cost: 0, createdAt: 1, updatedAt: 1,
  }) as unknown as Report;
const chat = (vaultId: string) =>
  ({
    id: "c1", title: "Health chat", model: "maker/steady", vaultLabel: "V", createdAt: 1, updatedAt: 1,
    messages: [
      { id: "q", role: "user", metadata: { createdAt: "2026-12-01" }, parts: [{ type: "text", text: "how am I" }] },
      { id: "a", role: "assistant", metadata: { createdAt: "2026-12-01", vaultId }, parts: [{ type: "text", text: `"${SECRET}" (Private/Diary.md:1)` }] },
    ],
  }) as unknown as StoredChat;

let bodies: { messages: unknown[] }[];
beforeEach(async () => {
  await resetApp();
  bodies = stubOpenRouter([freeModel("maker/steady", "Maker: Steady", PRICE)], () => sse("Done.")) as typeof bodies;
});
afterEach(closeApp);
const box = () => $<HTMLTextAreaElement>(".view:not([hidden]) .composer textarea")!;
const problems = () => $$(".composer-problems li").map((l) => l.textContent).join(" ");
const answers = () => $$(".view:not([hidden]) .row-assistant .md").length;
const isSent = (body: unknown = bodies) => JSON.stringify(body).includes("zebra");

async function open(vaultId: string) {
  await putReport(report(vaultId));
  await putChat(chat(vaultId));
  await openApp({ props: { pref: "maker/steady" }, prepare: ({ analysis }) => void analysis.put(report(vaultId)) });
}
async function link(name: string) {
  const option = () => $$(".link-menu [role=option]").find((o) => o.querySelector(".list-main")?.textContent === name);
  box().focus();
  type(box(), "@Heal");
  await until(option);
  for (let i = 0; i < 20 && box().getAttribute("aria-activedescendant") !== option()!.id; i++) {
    key("ArrowDown", {}, box());
    await new Promise((r) => setTimeout(r, 5));
  }
  key("Enter", {}, box());
  await until(() => !$(".link-menu"));
  type(box(), `${box().value}and now?`);
  key("Enter", {}, box());
}

test.each([["Health report", HERE], ["Health report", "other"], ["Health chat", HERE], ["Health chat", "other"]])("%s about vault %s isn't sent when it quotes a folder left out there", async (name, vaultId) => {
  leaveOut(vaultId, ["Private"]);
  await open(vaultId);
  await link(name);
  await until(problems);
  expect(problems()).toContain(name);
  expect(isSent()).toBe(false);
  expect(bodies).toHaveLength(0);
});

test.each(["Health report", "Health chat"])("%s is held back from the next question once its folder is left out in the other vault", async (name) => {
  await open("other");
  await link(name);
  await until(() => answers() === 1);
  expect(isSent(bodies[0])).toBe(true);
  leaveOut("other", ["Private"]);
  type(box(), "more");
  key("Enter", {}, box());
  await until(() => bodies.length === 2);
  expect(isSent(bodies[1])).toBe(false);
});

test("a folder with the same name in another vault changes nothing for what is about this one", async () => {
  leaveOut("other", ["Private"]);
  await open(HERE);
  await link("Health chat");
  await until(() => answers() === 1);
  expect(isSent(bodies[0])).toBe(true);
  type(box(), "more");
  key("Enter", {}, box());
  await until(() => bodies.length === 2);
  expect(isSent(bodies[1])).toBe(true);
});
