import { expect, test } from "vitest";
import { estimateTokens, fitToBudget } from "@/lib/context";

/* eslint-disable @typescript-eslint/no-explicit-any */
const BUDGET = 20_000;
const words = (tokens: number) => "word ".repeat(Math.ceil((tokens * 4) / 5));
const asked = (tokens = 20) => ({ role: "user", content: [{ type: "text", text: words(tokens) }] });
const said = (tokens = 100) => ({ role: "assistant", content: [{ type: "text", text: words(tokens) }] });
let ids = 0;
/** One step: some calls, and their results of this many tokens each. */
const step = (...sizes: number[]) => {
  const calls = sizes.map((size) => ({ toolCallId: `t${ids++}`, toolName: "read_note", size }));
  return [
    { role: "assistant", content: calls.map(({ size: _, ...c }) => ({ type: "tool-call", ...c, input: { path: "a.md" } })) },
    { role: "tool", content: calls.map(({ size, ...c }) => ({ type: "tool-result", ...c, output: { type: "text", value: words(size) } })) },
  ];
};
const tokens = (messages: any[]) => messages.reduce((sum, m) => sum + estimateTokens(JSON.stringify(m.content)) + 4, 0);
const isCleared = (m: any) => m.role === "tool" && m.content.every((p: any) => p.output.value.startsWith("[Result removed"));

/** Sends a conversation again after every message a model would answer, as an answer with many steps does. */
function sendAll(messages: any[], budget = BUDGET) {
  const sent: any[][] = [];
  messages.forEach((m, i) => {
    if (m.role !== "assistant") sent.push(fitToBudget(messages.slice(0, i + 1), budget).messages);
  });
  const jumps = sent.slice(1).filter((now, i) => !sent[i].every((m, at) => JSON.stringify(m) === JSON.stringify(now[at]))).length;
  return { sent, jumps };
}

test("a conversation that fits is left alone", () => {
  const messages = [asked(), ...step(500), said()];
  const fitted = fitToBudget(messages, BUDGET);
  expect(fitted.messages).toEqual(messages);
  expect(fitted.dropped).toBe(0);
  expect(fitted.tokens).toBe(tokens(messages));
});

test("room is made a quarter of the budget at a time, so most requests only add to the last one", () => {
  const answer = () => [asked(), ...Array.from({ length: 8 }, () => step(1000)).flat(), said(300)];
  const messages = Array.from({ length: 12 }, answer).flat();
  const { sent, jumps } = sendAll(messages);
  const grown = tokens(messages) - BUDGET;
  expect(sent).toHaveLength(12 * 9);
  expect(jumps).toBeGreaterThan(5);
  expect(jumps).toBeLessThanOrEqual(Math.ceil(grown / (BUDGET / 4)));
  // and it doesn't throw away more than it has to
  for (const s of sent.slice(40)) expect(tokens(s)).toBeGreaterThan(BUDGET * 0.65);
});

test("a new question doesn't take away more than the answer before it did", () => {
  const long = [asked(), ...step(3000), said(), asked(), ...Array.from({ length: 10 }, () => step(3000)).flat(), said(300)];
  const before = fitToBudget(long.slice(0, -1), BUDGET).messages;
  const after = fitToBudget([...long, asked()], BUDGET).messages;
  expect(before.some(isCleared)).toBe(true);
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after).toHaveLength(before.length + 2);
});

test("whatever a conversation looks like, it stays inside the budget and in one piece", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 60; round++) {
    const messages: any[] = [];
    for (let q = 0; q < 6; q++) {
      messages.push(asked(random(400)));
      for (let s = random(7); s > 0; s--) messages.push(...step(...Array.from({ length: 1 + random(3) }, () => random(2500))));
      messages.push(said(random(900)));
    }
    messages.push(asked(), ...step(random(4000)));
    const { sent } = sendAll(messages);
    for (const s of sent) {
      expect(tokens(s)).toBeLessThanOrEqual(BUDGET);
      expect(s[0].role).toBe("user");
      s.forEach((m, i) => {
        if (m.role !== "tool") return;
        expect(m.content.map((p: any) => p.toolCallId)).toEqual(s[i - 1].content.map((p: any) => p.toolCallId));
      });
    }
    expect(sent.at(-1)!.slice(-3)).toEqual(messages.slice(-3));
  }
});

test("the latest turn and its newest result stay, even when they are too big", () => {
  const messages = [asked(), said(), asked(), ...step(9000), ...step(30_000)];
  const { messages: kept, dropped } = fitToBudget(messages, BUDGET);
  expect(dropped).toBe(2);
  expect(kept).toHaveLength(5);
  expect(kept[0]).toEqual(messages[2]);
  expect(isCleared(kept[2])).toBe(true);
  expect(kept[4]).toEqual(messages[6]);
});

test("reasoning counts once, however often the provider's package attaches it", () => {
  const providerOptions = { openrouter: { reasoning_details: [{ type: "reasoning.text", text: words(8000) }] } };
  const thinking = {
    role: "assistant",
    content: [
      { type: "reasoning", text: words(8000), providerOptions },
      { type: "tool-call", toolCallId: "a", toolName: "read_note", input: {}, providerOptions },
    ],
  };
  const messages = [asked(), said(), asked(), thinking, { role: "tool", content: [{ type: "tool-result", toolCallId: "a", toolName: "read_note", output: { type: "text", value: "x" }, providerOptions }] }];
  expect(fitToBudget(messages, BUDGET).messages).toEqual(messages);
});
