import { convertToModelMessages, type UIMessage } from "ai";
import { beforeAll, expect, test } from "vitest";
import { budgetFor, estimateTokens, fitToBudget, getContextLength } from "@/lib/context";
import type { Engine } from "@/lib/engine/protocol";
import { contextUsage } from "@/lib/usage";
import { engineFor } from "./engine-fakes";
import { ask, script, user } from "./fake-chat";

/* eslint-disable @typescript-eslint/no-explicit-any */
const NOTES = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`Log/${i}.md`, `# Day ${i}\n${`"Option ${i}" came up again. `.repeat(200)}`]));
const empty = () => contextUsage([], "small/model").used;
let messages: UIMessage[] = [];

beforeAll(async () => {
  const reasoning = [{ type: "reasoning.text", text: "Which one was it? ".repeat(60), format: "anthropic-claude-v1", signature: "s" }];
  const read = (i: number) => ({ reasoning, calls: [["read_note", { path: `Log/${i}.md` }], ["read_note", { path: `Gone/${i}.md` }]] as [string, object][] });
  const { engine } = await engineFor(NOTES);
  for (const q of [0, 1, 2]) {
    script(...Array.from({ length: 8 }, (_, i) => read(q * 8 + i)), { text: "Option 7. ".repeat(40) });
    messages.push(user(`q${q}`, "What came up?") as UIMessage);
    messages.push(await ask(messages, { engine: engine as unknown as Engine }));
  }
  await getContextLength("small/model"); // the list of models is known
});

test("the ring shows what is really sent, before and after a chat outgrows the model", async () => {
  const budget = budgetFor(32_000);
  let full = 0;
  for (let n = 1; n <= messages.length; n++) {
    const chat = messages.slice(0, n);
    const { tokens, dropped } = fitToBudget(await convertToModelMessages(chat), budget);
    const { used, pct } = contextUsage(chat, "small/model");
    expect(Math.abs(used - empty() - tokens)).toBeLessThan(tokens * 0.02);
    expect(pct).toBe(Math.min(100, Math.round((used / budget) * 100)));
    if (dropped) full++;
  }
  expect(full).toBeGreaterThan(1);
});

test("an empty or odd chat can be measured", () => {
  expect(contextUsage([], "small/model").pct).toBeLessThan(5);
  const odd: any[] = [null, {}, { role: "assistant" }, { role: "user", parts: null }, { role: "assistant", parts: [null, { type: "tool-x" }, { type: "file" }] }];
  expect(contextUsage(odd, "small/model").used).toBeLessThan(empty() + 100);
  const written = [user("1", "Hello there.")];
  expect(contextUsage(written, "small/model").used).toBeGreaterThanOrEqual(empty() + estimateTokens("Hello there."));
});

test("a limit of the person's own counts when it is smaller than what the model can hold", () => {
  expect(budgetFor(1_000_000, 16_000)).toBe(16_000);
  expect(budgetFor(32_000, 64_000)).toBe(budgetFor(32_000));
  expect(budgetFor(32_000, 0)).toBe(budgetFor(32_000));
  expect(contextUsage([], "small/model", 16_000).budget).toBe(16_000);
});
