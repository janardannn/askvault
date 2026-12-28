// @vitest-environment jsdom
/** The lists of chats and reports, while things change here, in other tabs and on other devices. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getChat, listChats, putChat, saveTurn, setThorough, type StoredChat } from "@/lib/chats";
import { sse, stubOpenRouter, until } from "./helpers";
import { answers, box, card, cards, front, newChat, openOld, plan, questions, report, saved, say, steady, wait } from "./thorough-kit";
import { $, closeApp, eventually, MODELS, openApp, press, resetApp, type } from "./ui-app";

const disk = vi.hoisted(() => ({ slow: 0 }));
// many long chats, with pictures and PDFs in them, take longer to read than a few reports
vi.mock("@/lib/chats", async (original) => {
  const real = await original<typeof import("@/lib/chats")>();
  return {
    ...real,
    listChats: async () => {
      const all = await real.listChats();
      if (disk.slow) await new Promise((r) => setTimeout(r, disk.slow));
      return all;
    },
  };
});
let reply: () => Response | Promise<Response>;
beforeEach(async () => {
  disk.slow = 0;
  await resetApp();
  reply = () => sse("Four berths.");
  stubOpenRouter(MODELS, () => reply());
});
afterEach(async () => {
  disk.slow = 0;
  await closeApp();
});
const looked = () => document.dispatchEvent(new Event("visibilitychange"));

test("a report that gets ready while the lists are read shows as ready", async () => {
  const { workspace } = await openApp({ ...steady, pace: 15 });
  await plan();
  await saved();
  await press("Start reading", card());
  await until(() => $(".run-running"));
  disk.slow = 600;
  await say("Meanwhile?");
  await until(() => answers() === 1);
  await until(() => cards()[0].querySelector(".coverage"));
  await wait(1300);
  expect((await workspace.analysis.list())[0].state).toBe("done");
  expect(cards()[0].querySelector(".coverage")).not.toBeNull();
});

test("a reading that was just started isn't called deleted", async () => {
  await openApp({ ...steady, pace: 1500 });
  disk.slow = 400;
  await plan();
  await press("Start reading", card());
  await until(() => $(".run-running"));
  let said = "";
  for (let i = 0; i < 30; i++, await wait(20)) if (/isn’t here/.test(card().textContent!)) said = card().textContent!;
  expect(said).toBe("");
});

test("a report that another tab deleted leaves the list, also when it was heard of before", async () => {
  const { workspace, analysis } = await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report()) });
  await openOld();
  analysis.put(report({ title: "Another name", updatedAt: 50 }));
  await wait(20);
  await workspace.analysis.remove("old");
  looked();
  await until(() => card()?.textContent?.includes("This report isn’t here."));
});

test.each([0, 3])("a deleted report leaves the list when it is from a device whose clock is %i minutes ahead", async (minutes) => {
  const there = Date.now() + (minutes - 1) * 60_000;
  const { workspace } = await openApp({ ...steady, prepare: ({ analysis }) => void analysis.put(report({ createdAt: there, updatedAt: there })) });
  await press(/^Reports/, $(".sidebar")!);
  await press("Delete report Berths over the years");
  await press("Delete?");
  await until(() => !$(".sidebar")!.textContent!.includes("Berths over the years"));
  expect(await workspace.analysis.list()).toEqual([]);
});

const turn = (id: string, role: string, text: string) => ({ id, role, metadata: role === "assistant" ? { model: "maker/steady" } : { filters: {} }, parts: [{ type: "text", text }] }) as never;
const berths: StoredChat = { id: "c1", title: "Berths", model: "maker/steady", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1, messages: [turn("q1", "user", "One?"), turn("a1", "assistant", "First.")] };

test("what another tab said in the open chat is taken in, also when an answer in another chat ended meanwhile", async () => {
  await putChat(berths);
  await openApp(steady);
  let letGo = () => {};
  const hold = new Promise<void>((r) => (letGo = r));
  reply = async () => (await hold, sse("Slow answer."));
  await say("tides?");
  await eventually(async () => (await listChats()).length === 2);
  await wait(100);
  await press(/^Berths/, $(".sidebar")!);
  await until(() => front().textContent!.includes("First."));
  await wait(50);
  // the other tab goes on in the chat that is in front here
  await saveTurn({ id: "c1", messages: [...berths.messages, turn("q2", "user", "Two?"), turn("a2", "assistant", "Said in the other tab.")], model: "maker/steady", vaultLabel: "Fjord notes" });
  letGo();
  await until(() => front().textContent!.includes("Said in the other tab."));
  reply = () => sse("Next.");
  await say("Three?");
  await until(() => front().textContent!.includes("Next."));
  await eventually(async () => (await getChat("c1"))!.messages.length === 6);
  expect(JSON.stringify(await getChat("c1"))).toContain("Said in the other tab.");
});

test("a question that was asked while the lists were read stays on screen, also when another tab spoke in the chat before", async () => {
  await putChat(berths);
  await openApp(steady);
  await press(/^Berths/, $(".sidebar")!);
  await until(() => front().textContent!.includes("First."));
  await wait(100);
  await saveTurn({ id: "c1", messages: [...berths.messages, turn("q2", "user", "Two?"), turn("a2", "assistant", "Second.")], model: "maker/steady", vaultLabel: "Fjord notes" });
  disk.slow = 300;
  looked();
  await wait(20);
  disk.slow = 600;
  await plan();
  await wait(900);
  expect(questions().at(-1)).toContain("every decision");
});

test("a chat isn't drawn anew for its own answers, one after another", async () => {
  await openApp(steady);
  await say("One?");
  await until(() => answers() === 1);
  const mine = box();
  disk.slow = 60; // the lists come in late, when more was said already
  for (let i = 2; i <= 4; i++) {
    await say(`Question ${i}`);
    await until(() => answers() === i);
  }
  type(box(), "half typed");
  await wait(400);
  expect(box()).toBe(mine);
  expect(box().value).toBe("half typed");
  expect(questions()).toHaveLength(4);
});

test("a reading from another device is shown, and the next question doesn't undo it", async () => {
  const { analysis } = await openApp(steady);
  await plan();
  const chat = await saved();
  await newChat();
  await wait(600);
  await press(/^every decision/, $(".sidebar .side-scroll")!);
  await until(() => card());
  analysis.put(report({ id: "theirs", state: "running", markdown: "" }));
  await setThorough(chat.id, chat.messages[1].id, { scope: { kind: "relevant" }, report: "theirs" });
  looked();
  await until(() => card().querySelector(".run"));
  await say("And since?");
  await until(() => answers() === 1);
  await eventually(async () => (await getChat(chat.id))!.messages.length === 4);
  expect(JSON.stringify((await getChat(chat.id))!.messages)).toContain('"theirs"');
});
