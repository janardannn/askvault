/** The cost that is shown before a question is sent, held against what is really sent. */
import { beforeEach, expect, test } from "vitest";
import { finely } from "@/app/lib/format";
import { findModel, pricesFor, refreshCatalog, resetCatalogForTests } from "@/lib/catalog";
import { budgetFor, estimateTokens, fitToBudget } from "@/lib/context";
import { countTokens } from "@/lib/engine/parse";
import { FIXED_TOKENS, inputShare, sendCost, WEB_FIXED_TOKENS, type ToSend } from "@/lib/send-cost";
import { sizeOfChat } from "@/lib/usage";
import { WEB_PRICE } from "@/lib/web-search";
import { ask, script, sent, user } from "./fake-chat";
import { freeModel, sse, stubOpenRouter } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
const long = { overrides: [{ min_prompt_tokens: 500_000, prompt: "0.00001", completion: "0.00005" }, { min_prompt_tokens: 200_000, prompt: "0.000004", completion: "0.00002" }] };
beforeEach(async () => {
  resetCatalogForTests();
  stubOpenRouter([
    freeModel("maker/paid", "Paid", { context_length: 1_000_000, pricing: { prompt: "0.000002", completion: "0.00001", ...long } }),
    freeModel("maker/small", "Small", { context_length: 32_000, pricing: { prompt: "0.000002", completion: "0.00001" } }),
    freeModel("maker/free", "Free"),
    freeModel("anthropic/holds", "Holds", { context_length: 200_000, pricing: { prompt: "0.000004", completion: "0.00002", input_cache_read: "0.0000004", input_cache_write: "0.000005", input_cache_write_1h: "0.000008" } }),
    freeModel("openai/holds", "Holds too", { context_length: 200_000, pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000002", input_cache_write: "0.0000025" } }),
  ], () => sse(""));
  await refreshCatalog(true);
});
const cost = (over: Partial<ToSend> = {}) => sendCost({ model: "maker/paid", text: "", linked: 0, memory: null, chat: null, extra: "", web: false, reuse: "short", ...over });
const chat = (tokens: number) => () => ({ tokens, trimmed: false });
const says = (id: string, role: string, text: string) => ({ id, role, parts: [{ type: "text", text }] }) as any;

test.each([[false, FIXED_TOKENS], [true, FIXED_TOKENS + WEB_FIXED_TOKENS]])("what goes with every request is about as big as the app says, web %s", async (web, said) => {
  script({ text: "Yes." });
  await ask([user("1", "x")], { getWeb: () => web });
  const [body] = sent;
  const system = body.messages.filter((m: any) => m.role === "system");
  const real = estimateTokens(JSON.stringify(system)) + estimateTokens(JSON.stringify(body.tools));
  expect(Math.abs(real - said) / real, `really ${real}`).toBeLessThan(0.08);
});

test("every part is counted, at the price of the model", () => {
  const all = cost({ text: "x".repeat(400), linked: 5000, chat: chat(3000), extra: "y".repeat(80) });
  expect(all).toMatchObject({ question: 100, linked: 5000, chat: 3000, fixed: FIXED_TOKENS + 20, trimmed: false, above: null, search: 0 });
  expect(all.total).toBe(8100 + FIXED_TOKENS + 20);
  expect(all.cost).toBeCloseTo((all.total * 2) / 1e6);
  expect(all.answer).toBeCloseTo(0.0055);
  expect(cost({ memory: { tokens: 700, isMost: true } })).toMatchObject({ memory: 700, isMost: true, total: 700 + FIXED_TOKENS });
  expect(cost({ web: true })).toMatchObject({ search: WEB_PRICE, fixed: FIXED_TOKENS + WEB_FIXED_TOKENS });
});

test("a free model costs nothing, and one that isn't known has no price", () => {
  expect(cost({ model: "maker/free", linked: 9000 })).toMatchObject({ cost: 0, answer: 0 });
  expect(cost({ model: "gone/model" })).toMatchObject({ cost: null, answer: null });
});

test("a chat that no longer fits is counted as it is really cut", () => {
  // one long answer: the whole turn goes once a new question follows it
  const one = sizeOfChat([says("1", "user", "Tell me."), says("2", "assistant", "b".repeat(60_000))], "maker/paid", 16_000);
  expect(one(100)).toMatchObject({ trimmed: false });
  expect(one(100).tokens).toBeGreaterThan(15_000);
  expect(one(1_500)).toEqual({ tokens: 0, trimmed: true });

  const messages = Array.from({ length: 12 }, (_, i) => says(String(i), i % 2 ? "assistant" : "user", "c".repeat(12_000)));
  const size = sizeOfChat(messages, "maker/small");
  const sizeNow = size(500);
  const real = fitToBudget([...messages.map((m) => ({ role: m.role, content: m.parts })), { role: "user", content: "d".repeat(2_000) }], budgetFor(32_000));
  expect(sizeNow.trimmed).toBe(true);
  expect(Math.abs(sizeNow.tokens + 500 - real.tokens)).toBeLessThan(200);
  const all = cost({ model: "maker/small", text: "d".repeat(2_000), chat: size });
  expect(all).toMatchObject({ trimmed: true, chat: sizeNow.tokens, total: 500 + sizeNow.tokens + FIXED_TOKENS });
});

test("where holding text costs extra, that is in the price", () => {
  const at = (model: string, reuse: ToSend["reuse"], over: Partial<ToSend> = {}) => {
    const { cost: dollars, total, holds, again } = cost({ model, reuse, linked: 30_000, ...over });
    return { perMillion: Math.round((dollars! / total) * 1e7) / 10, holds, again };
  };
  expect(at("anthropic/holds", "short")).toMatchObject({ perMillion: 5, holds: true, again: null });
  expect(at("anthropic/holds", "long")).toMatchObject({ perMillion: 8, holds: true });
  expect(at("anthropic/holds", "off")).toMatchObject({ perMillion: 4, holds: false });
  expect(at("openai/holds", "long")).toMatchObject({ perMillion: 5 }); // 2.5 times, which only its guide says
  expect(at("maker/paid", "long")).toMatchObject({ perMillion: 2, holds: false });
  // what it still holds from the last question is much cheaper
  const { again } = at("anthropic/holds", "short", { linked: 0, chat: chat(100_000) });
  expect(again).toBeCloseTo(((100_000 + FIXED_TOKENS) * 0.4) / 1e6, 5);
});

test("text counts the same before and after it was sent, in every script", () => {
  const text = "今日は港で長く話しました。".repeat(200);
  expect(estimateTokens(text)).toBe(countTokens(text));
  expect(cost({ text }).question).toBeGreaterThan(text.length * 0.8);
  expect(sizeOfChat([says("1", "user", text)], "maker/paid")(0).tokens).toBeGreaterThan(text.length * 0.8);
});

test("a very long request is counted at the higher price it has", () => {
  const model = findModel("maker/paid")!;
  expect(model.long).toEqual([{ above: 200_000, inCost: 4, outCost: 20 }, { above: 500_000, inCost: 10, outCost: 50 }]);
  expect(pricesFor(model, 600_000)).toEqual({ inCost: 10, outCost: 50, above: 500_000 });
  expect(pricesFor(model, 199_999)).toEqual({ inCost: 2, outCost: 10, above: null });
  const all = cost({ linked: 300_000 });
  expect(all.above).toBe(200_000);
  expect(all.cost).toBeCloseTo((all.total * 4) / 1e6);
});

test("the chat so far counts what would be sent, without the fixed part", () => {
  const { tokens } = sizeOfChat([says("1", "user", "a".repeat(4000)), says("2", "assistant", "b".repeat(4000))], "maker/paid")(0);
  expect(sizeOfChat([], "maker/paid")(0)).toEqual({ tokens: 0, trimmed: false });
  expect(tokens).toBeGreaterThan(1990);
  expect(tokens).toBeLessThan(2100);
});

test("amounts under a cent are shown as they are", () => {
  expect([0, 0.00004, 0.00042, 0.0009, 0.0042, 0.00801, 0.0096, 0.02, 0.013, 0.0994, 0.0996, 0.42, 3].map(finely)).toEqual(["$0.00", "under $0.0001", "$0.00042", "$0.0009", "$0.0042", "$0.008", "$0.01", "$0.02", "$0.013", "$0.099", "$0.10", "$0.42", "$3.00"]);
});

test("the bill is split by what the company charged, or else by the prices", () => {
  // 1000 in at $2 and 100 out at $10, per million
  expect(inputShare("maker/paid", { input: 1000, output: 100 })).toBeCloseTo(2 / 3);
  expect(inputShare("maker/paid", { input: 1000, output: 100, charged: { input: 0.001, output: 0.003 } })).toBe(0.25);
  expect(inputShare("maker/paid", { input: 1000, output: 100, charged: { input: 0, output: 0 } })).toBeCloseTo(2 / 3); // that says nothing
  // held text at a tenth of the price, and text that is held from now on at a quarter more
  expect(inputShare("anthropic/holds", { input: 10_000, output: 0 })).toBe(1);
  expect(inputShare("anthropic/holds", { input: 10_000, output: 1000, cached: 10_000 })).toBeCloseTo(4 / 24);
  expect(inputShare("anthropic/holds", { input: 10_000, output: 1000, written: 10_000 })).toBeCloseTo(50 / 70);
  expect(inputShare("nobody/knows", { input: 10, output: 10 })).toBeNull();
});
