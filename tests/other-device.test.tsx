// @vitest-environment jsdom
/** A chat that is open here while another device renames it, pins it or chooses another model for it. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test } from "vitest";
import { getChat, putChat, type StoredChat } from "@/lib/chats";
import { syncRecords } from "@/lib/storage/sync";
import { toRecord } from "@/lib/storage/records";
import { applyLocal } from "@/lib/storage/local";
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
/** What a sync does with a version from another device. */
async function arrives(chat: StoredChat) {
  await applyLocal(toRecord("chat", chat.id, JSON.parse(JSON.stringify(chat)))!);
  fake.storage.incoming();
}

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

test("a model chosen here isn't undone by an older copy that was only pinned", async () => {
  await open();
  $(".topbar .switcher-trigger")!.click();
  await press(/Other/);
  await until(() => model()?.includes("Other"));
  const mine = await eventually(async () => { const c = await getChat("c1"); return c!.pref === "maker/other" && c; });
  // the other device still has the version from before, and pins it a minute later
  const theirs: StoredChat = { ...base, pinned: true, editedAt: mine.editedAt! + 60_000 };
  const rec = (c: StoredChat) => toRecord("chat", c.id, JSON.parse(JSON.stringify(c)))!;
  const { toLocal } = syncRecords([rec(mine)], [rec(theirs)]);
  expect(toLocal).toHaveLength(1);
  await arrives(theirs);
  await pause(200);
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
  await applyLocal(toRecord("chat", "c1", { ...asked, title: "Renamed", titleCustom: true, editedAt: asked.updatedAt + 5 })!);
  if (ms) { fake.storage.incoming(); await pause(ms); go(); } else { go(); fake.storage.incoming(); }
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
