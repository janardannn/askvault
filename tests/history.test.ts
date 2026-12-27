import { convertToModelMessages, validateUIMessages } from "ai";
import { expect, test } from "vitest";
import { repairHistory, withLastWords } from "@/lib/history";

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

test("an answer that ends in thoughts gets words in their place, and other messages stay as they are", () => {
  const step = { type: "step-start" };
  const thought = { type: "reasoning", text: "hm" };
  const call = { type: "tool-search_notes", toolCallId: "a", state: "output-available", input: {}, output: [] };
  const cut = { id: "1", role: "assistant", parts: [step, thought, call, step, thought] };
  expect(withLastWords(cut).parts).toEqual([step, thought, call, step, { type: "text", text: expect.stringContaining("cut off") }]);
  for (const parts of [[step, thought, call], [step, thought, { type: "text", text: "Half" }], [{ type: "text", text: "old" }]]) {
    const whole = { id: "1", role: "assistant", parts };
    expect(withLastWords(whole)).toBe(whole);
  }
  const question = { id: "2", role: "user", parts: [{ type: "file" }] };
  expect(withLastWords(question)).toBe(question);
});
