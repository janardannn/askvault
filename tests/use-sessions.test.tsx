// @vitest-environment jsdom
/** Opening a chat from a list that is a moment behind what was saved. */
import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteChat, listChats, putChat, type StoredChat } from "@/lib/chats";
import { useSessions } from "@/lib/use-sessions";
import { until } from "./helpers";

const said = (id: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text: id }] });
const older: StoredChat = { id: "c1", title: "Berths", model: "m", vaultLabel: "v", createdAt: 1, updatedAt: 1, messages: [said("one")] };
const newer: StoredChat = { ...older, updatedAt: 2, pref: "maker/steady", messages: [said("one"), said("two")] };

let root: Root;
let now: ReturnType<typeof useSessions>;
let busy: ReadonlySet<string>;
const NONE: ReadonlySet<string> = new Set();
const render = () => act(() => root.render(<Chats />));
const Chats = () => ((now = useSessions(busy)), null);
const front = () => now.sessions.find((s) => s.id === now.active)!;

beforeEach(async () => {
  for (const c of await listChats()) await deleteChat(c.id);
  await putChat(newer);
  busy = NONE;
  root = createRoot(document.createElement("div"));
  render();
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

test("a chat gets what was saved since the list was read", async () => {
  act(() => now.open(older));
  await until(() => front().messages.length === 2);
  expect(front().pref).toBe("maker/steady");
});

test("also when it is opened at the very moment it is being closed", async () => {
  act(() => now.open(newer));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  act(() => now.startNew());
  act(() => {
    vi.advanceTimersByTime(1000); // it is closed, but the screen doesn't show that yet
    now.open(older);
  });
  vi.useRealTimers();
  await until(() => front().messages.length === 2);
  expect(front().pref).toBe("maker/steady");
});

test("a chat that is still open stays as it is, with an answer that isn't saved yet", async () => {
  act(() => now.open(newer));
  const { key } = front();
  busy = new Set(["c1"]);
  render();
  act(() => now.startNew());
  act(() => now.open(older));
  await new Promise((r) => setTimeout(r, 50));
  expect(front().id).toBe("c1");
  expect(front().key).toBe(key);
  expect(now.sessions.filter((s) => s.id === "c1")).toHaveLength(1);
});
