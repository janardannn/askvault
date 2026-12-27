import { convertToModelMessages, validateUIMessages } from "ai";
import { expect, test } from "vitest";
import { repairHistory } from "@/lib/history";

/* eslint-disable @typescript-eslint/no-explicit-any */
const user = (id: string) => ({ id, role: "user", parts: [{ type: "text", text: "q" }] });

test("a healthy chat is returned untouched", () => {
  const messages = [user("1"), { id: "2", role: "assistant", parts: [{ type: "text", text: "a" }] }];
  expect(repairHistory(messages)).toBe(messages);
});

test("empty replies are dropped", () => {
  const messages: any[] = [user("1"), { id: "2", role: "assistant", parts: [] }, { id: "3", role: "assistant", parts: [{ type: "step-start" }] }];
  expect(repairHistory(messages).map((m) => m.id)).toEqual(["1"]);
});

test("an unfinished tool call gets a result, so the chat can be sent again", async () => {
  const messages: any[] = [
    user("1"),
    { id: "2", role: "assistant", parts: [
      { type: "tool-search_vault", toolCallId: "c1", state: "input-available", input: { query: "x" } },
      { type: "tool-search_vault", toolCallId: "c2", state: "input-streaming", input: {} },
    ] },
    user("3"),
  ];
  const model = await convertToModelMessages(await validateUIMessages({ messages: repairHistory(messages) }));
  const calls = model.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((p: any) => /^tool-/.test(p.type));
  expect(calls.map((p: any) => [p.type, p.toolCallId])).toEqual([["tool-call", "c1"], ["tool-result", "c1"]]);
});

test("a call to a tool that doesn't exist, cut off midway, is repaired too", async () => {
  const messages: any[] = [
    user("1"),
    { id: "2", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "made_up", toolCallId: "c1", state: "input-available", input: {} }] },
    user("3"),
  ];
  const model = await convertToModelMessages(await validateUIMessages({ messages: repairHistory(messages) }));
  expect(JSON.stringify(model)).toContain('"tool-result"');
});
