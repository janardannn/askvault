// @vitest-environment jsdom
import "fake-indexeddb/auto";
import type { UIMessage } from "ai";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ATTACHED, type AttachedGroup, type AttachedNote, type Outgoing } from "@/lib/attach/types";
import { refreshCatalog, resetCatalogForTests } from "@/lib/catalog";
import { deleteChat, getChat, listChats, type MetaEvt } from "@/lib/chats";
import type { Filters } from "@/lib/engine/protocol";
import { useChatSession } from "@/lib/use-chat-session";
import { createFakeWorkspace } from "./fake-workspace";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { eventually, toolCall } from "./ui-app";

/* eslint-disable @typescript-eslint/no-explicit-any */
const MODELS = ["maker/one", "maker/two"].map((id) => freeModel(id, `Maker: ${id}`, { pricing: { prompt: "0.000001", completion: "0.000001" } }));
const HARBOUR = "Projects/Harbour app/Harbour app.md";
const harbour: AttachedNote = { kind: "note", title: "Harbour app", token: "[[Harbour app]]", tokens: 9, path: HARBOUR, text: "We picked SQLite on the device." };
const recipes: AttachedGroup = { kind: "group", title: "Recipes", token: "@Recipes", tokens: 9, filters: { folder: "Recipes" }, notes: 2 };

let root: Root | null = null;
let session: ReturnType<typeof useChatSession>;
let props = { pref: "maker/one", filters: {} as Filters };

beforeEach(async () => {
  localStorage.clear();
  resetCatalogForTests();
  props = { pref: "maker/one", filters: {} };
  for (const c of await listChats()) await deleteChat(c.id);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

async function open(initialMessages: UIMessage[] = [], initialEvents: MetaEvt[] = []) {
  await refreshCatalog(true);
  const fake = createFakeWorkspace();
  const Chat = () => {
    session = useChatSession({ id: "c1", initialMessages, initialEvents, workspace: fake.workspace, vaultLabel: "Fjord notes", own: null, effort: null, remembers: true, extra: "", onSaved: () => {}, ...props });
    return null;
  };
  root = createRoot(document.createElement("div"));
  const render = () => act(() => root!.render(<Chat />));
  render();
  return { ...fake, set: (next: Partial<typeof props>) => ((props = { ...props, ...next }), render()) };
}
const texts = () => session.messages.map((m) => m.parts.map((p: any) => (p.type === "text" ? p.text : "")).join(""));
const kinds = () => session.events.map((e) => [e.kind, texts()[session.messages.findIndex((m) => m.id === e.afterId)]]);
/** Sends a question, and waits for the answer that makes the chat this long. */
async function ask(question: Outgoing, count: number) {
  const last = session.messages.at(-1)?.id;
  session.send(question);
  await until(() => !session.busy && session.messages.length === count && session.messages.at(-1)!.id !== last);
}
const said = (request: any) => JSON.stringify(request.messages.at(-1));

test("a question keeps everything it was sent with, text first", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("SQLite."));
  const { set } = await open();
  set({ filters: { folder: "Projects" } });
  await ask({ text: "Which database in [[Harbour app]]?", attached: [harbour, recipes], only: true, format: "short" }, 2);
  const [question] = session.messages;
  expect(question.parts).toEqual([
    { type: "text", text: "Which database in [[Harbour app]]?" },
    { type: ATTACHED, data: harbour },
    { type: ATTACHED, data: recipes },
  ]);
  expect(question.metadata).toEqual({ createdAt: expect.any(String), filters: { folder: "Projects" }, only: true, format: "short", vaultId: "fake" });
  expect(said(bodies.at(-1))).toMatch(/We picked SQLite.*Which database.*Use only what.*at most three sentences/);
  const stored = await eventually(async () => ((await getChat("c1"))?.messages.length === 2 ? getChat("c1") : null));
  expect(stored.messages[0].parts).toEqual(question.parts);
  expect(stored.title).toBe("Which database in [[Harbour app]]?");

  await ask({ text: "Thanks" }, 4);
  expect(session.messages[2].metadata).toEqual({ createdAt: expect.any(String), filters: { folder: "Projects" } });
  expect(session.messages[2].parts).toEqual([{ type: "text", text: "Thanks" }]);
  session.send({ text: "  " });
  expect(session.busy).toBe(false);
});

test("the tools keep to what was linked, also when the answer is tried again", async () => {
  let fail = false;
  stubOpenRouter(MODELS, (body) =>
    fail ? Response.json({ error: { message: "bad request" } }, { status: 400 }) : body.messages.at(-1).role === "tool" ? sse("Done.") : toolCall("list_notes", {}),
  );
  const { engine, set } = await open();
  const limits = () => engine.named("listNotes").at(-1)!.args[0];
  set({ filters: { after: "2026-01-01" } });
  await ask({ text: "q", attached: [harbour, recipes], only: true }, 2);
  const only = limits();
  expect(JSON.stringify(only)).toContain(HARBOUR);

  await ask({ text: "And everywhere?" }, 4);
  expect(JSON.stringify(limits())).not.toContain(HARBOUR);

  // an answer that fails, while the filters of the chat move on
  fail = true;
  session.send({ text: "Again", attached: [harbour, recipes], only: true });
  await until(() => session.events.at(-1)?.kind === "error");
  fail = false;
  set({ filters: {} });
  session.retry();
  await until(() => !session.busy && session.messages.length === 6);
  expect(limits()).toEqual(only);
  expect(session.events).toEqual([]);
});

test("a changed question takes the place of the old one and of everything after it", async () => {
  const bodies = stubOpenRouter(MODELS, () => sse("ok"));
  const { set } = await open();
  await ask({ text: "one" }, 2);
  set({ pref: "maker/two" });
  await ask({ text: "two", attached: [harbour] }, 4);
  set({ pref: "maker/one" });
  await ask({ text: "three" }, 6);
  expect(kinds()).toEqual([["model", "ok"], ["model", "ok"]]);

  await ask({ text: "two, but better", attached: [recipes], replaces: session.messages[2].id }, 4);
  expect(texts()).toEqual(["one", "ok", "two, but better", "ok"]);
  // the first answer came from this model as well, so nothing changed any more
  expect(session.events).toEqual([]);
  expect(JSON.stringify(bodies.at(-1).messages)).not.toMatch(/We picked SQLite|three/);
  expect(JSON.stringify(session.messages)).not.toContain("messageId");
  const stored = await eventually(async () => ((await getChat("c1"))?.messages.length === 4 ? getChat("c1") : null));
  expect(stored.messages.map((m) => m.id)).toEqual(session.messages.map((m) => m.id));

  await ask({ text: "one, but better", replaces: session.messages[0].id }, 2);
  expect(texts()).toEqual(["one, but better", "ok"]);
});

test("markers before the changed question stay, and the ones after it go", async () => {
  const user = (id: string) => ({ id, role: "user", parts: [{ type: "text", text: id }] });
  const answer = (id: string, model: string) => ({ id, role: "assistant", metadata: { createdAt: "2026-01-01", model }, parts: [{ type: "text", text: id }] });
  const messages = [user("q1"), answer("a1", "maker/two"), user("q2"), answer("a2", "maker/one"), user("q3"), answer("a3", "maker/two")] as UIMessage[];
  const marker = (id: string, kind: MetaEvt["kind"], afterId: string | null): MetaEvt => ({ id, kind, afterId, label: id });
  stubOpenRouter(MODELS, () => sse("ok"));
  await open(messages, [marker("top", "compact", null), marker("m1", "model", "a1"), marker("c2", "compact", "q2"), marker("m2", "model", "a2"), marker("c3", "compact", "q3"), marker("e3", "error", "a3")]);
  await ask({ text: "q3 again", replaces: "q3" }, 6);
  expect(session.events.map((e) => e.id)).toEqual(["top", "m1", "c2"]);
  await ask({ text: "q2 again", replaces: "q2" }, 4);
  // a1 came from another model than the one that answers now
  expect(kinds()).toEqual([["compact", undefined], ["model", "a1"]]);
  expect(session.events[1].id).not.toBe("m1");
});

test("a question whose answer failed can be changed, the first one too", async () => {
  let fail = true;
  stubOpenRouter(MODELS, () => (fail ? Response.json({ error: { message: "bad request" } }, { status: 400 }) : sse("ok")));
  await open();
  session.send({ text: "wrong", attached: [harbour] });
  await until(() => session.events.at(-1)?.kind === "error" && !session.busy);
  fail = false;
  await ask({ text: "right", replaces: session.messages[0].id }, 2);
  expect(texts()).toEqual(["right", "ok"]);
  expect(session.events).toEqual([]);
});

test("a question that is no longer there is asked as a new one", async () => {
  stubOpenRouter(MODELS, () => sse("ok"));
  await open();
  await ask({ text: "one" }, 2);
  await ask({ text: "two", replaces: "gone" }, 4);
  // an answer can't be replaced by a question
  await ask({ text: "three", replaces: session.messages[1].id }, 6);
  expect(texts()).toEqual(["one", "ok", "two", "ok", "three", "ok"]);
});
