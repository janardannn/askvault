// @vitest-environment jsdom
/** A chat that is open here while another device renames it, pins it or chooses another model for it. */
import { afterEach, beforeEach, expect, test } from "vitest";
import { getChat, putChat, type StoredChat } from "@/lib/chats";
import { allSaved, comesFromElsewhere, serverInUse } from "./fake-server";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, eventually, key, openApp, press, resetApp, type } from "./ui-app";

const PAID = { pricing: { prompt: "0.0000004", completion: "0.0000012" }, reasoning: { supported_efforts: ["high", "low"], default_effort: "low" } };
let bodies: { model: string; messages: any[] }[];
let reply: () => Response | Promise<Response>;
let fake: Awaited<ReturnType<typeof openApp>>;
beforeEach(async () => {
  await resetApp();
  reply = () => sse("Done.");
  bodies = stubOpenRouter([freeModel("maker/steady", "Maker: Steady", PAID), freeModel("maker/other", "Maker: Other", PAID), freeModel("maker/third", "Maker: Third", PAID)], () => reply()) as typeof bodies;
});
afterEach(closeApp);
const box = () => $<HTMLTextAreaElement>(".view:not([hidden]) .composer textarea")!;
const answers = () => $$(".view:not([hidden]) .row-assistant .md").length;
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const model = () => $(".topbar .switcher-trigger")?.textContent;
const base: StoredChat = {
  id: "c1", title: "Berths", model: "maker/steady", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 5,
  messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "berths?" }] }, { id: "a1", role: "assistant", parts: [{ type: "text", text: "Four." }] }],
};
async function open(chat: StoredChat = base) {
  await putChat(chat);
  fake = await openApp({ props: { pref: "maker/steady" } });
  await press(new RegExp("^" + chat.title), $(".sidebar")!);
  await until(() => answers() === 1);
}
const arrives = (chat: StoredChat) => comesFromElsewhere("chat", chat.id, chat);

test("typed text and an open menu survive what another device chose", async () => {
  await open();
  box().focus();
  type(box(), "half typed");
  $(".topbar .switcher-trigger")!.click();
  await until(() => $$("[role=option], [role=menuitemradio], .switcher-menu, .switcher-panel").length);
  await arrives({ ...base, pref: "maker/other", editedAt: 9 });
  await until(() => model()?.includes("Other"));
  expect($$("[aria-expanded=true]").length).toBeGreaterThan(0);
  expect(box().value).toBe("half typed");
  await press(/Third/);
  await until(() => model()?.includes("Third"));
  await eventually(async () => (await getChat("c1"))!.pref === "maker/third");
  type(box(), "go"); key("Enter", {}, box());
  await until(() => answers() === 2);
  expect(bodies[0].model).toBe("maker/third");
});

test("while an answer is written: it goes on, and is saved with the new choice", async () => {
  await open();
  let go!: () => void;
  const wait = new Promise<void>((r) => (go = r));
  reply = async () => (await wait, sse("Long answer."));
  type(box(), "and now?"); key("Enter", {}, box());
  await until(() => bodies.length === 1);
  const asked = await eventually(async () => { const c = await getChat("c1"); return c!.messages.length === 3 && c; });
  type(box(), "next one");
  await arrives({ ...asked, pref: "maker/other", effort: "high", title: "Renamed", titleCustom: true, editedAt: asked.updatedAt + 5 });
  await until(() => model()?.includes("Other"));
  go();
  await until(() => answers() === 2);
  const done = await eventually(async () => { const c = await getChat("c1"); return c!.messages.length === 4 && c; });
  expect(done).toMatchObject({ pref: "maker/other", effort: "high", title: "Renamed" });
  expect(box().value).toBe("next one");
  key("Enter", {}, box());
  await until(() => bodies.length === 2);
  expect(bodies[1].model).toBe("maker/other");
});

test("a model chosen here isn't undone by a pin on the other device, whichever is saved first", async () => {
  await open();
  await allSaved();
  // the other device pins the chat before it hears of what is chosen here
  serverInUse().put("chat", "c1", { ...base, pinned: true, editedAt: Date.now() + 60_000 });
  $(".topbar .switcher-trigger")!.click();
  await press(/Other/);
  await until(() => model()?.includes("Other"));
  await eventually(async () => { const c = await getChat("c1"); return c!.pref === "maker/other" && c!.pinned; });
  await allSaved();
  expect(serverInUse().data("chat", "c1")).toMatchObject({ pref: "maker/other", pinned: true });
  await pause(100);
  type(box(), "go"); key("Enter", {}, box());
  await until(() => bodies.length === 1);
  expect(bodies[0].model).toBe("maker/other");
});

test.each([[0, 120], [5, 120], [0, 0]])("an answer that ends %i ms after a rename from elsewhere stays, when the lists take %i ms", async (ms, slow) => {
  await open();
  let go!: () => void;
  const wait = new Promise<void>((r) => (go = r));
  reply = async () => (await wait, sse("Precious answer."));
  type(box(), "and now?"); key("Enter", {}, box());
  await until(() => bodies.length === 1);
  const asked = await eventually(async () => { const c = await getChat("c1"); return c!.messages.length === 3 && c; });
  await pause(100); // onSaved has read the lists again
  const list = fake.workspace.analysis.list.bind(fake.workspace.analysis);
  fake.workspace.analysis.list = async () => { const l = await list(); if (slow) await pause(slow); return l; };
  const renamed = { ...asked, title: "Renamed", titleCustom: true, editedAt: asked.updatedAt + 5 };
  if (ms) { await arrives(renamed); await pause(ms); go(); } else { go(); await arrives(renamed); }
  await pause(600);
  const shown = answers();
  const db = (await getChat("c1"))!.messages.length;
  reply = () => sse("Next.");
  type(box(), "go on"); key("Enter", {}, box());
  await until(() => bodies.length === 2);
  await pause(300);
  expect(db).toBe(4);
  expect({ shown, kept: JSON.stringify(await getChat("c1")).includes("Precious") }).toEqual({ shown: 2, kept: true });
});
