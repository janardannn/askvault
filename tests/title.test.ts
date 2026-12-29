import { beforeEach, expect, test, vi } from "vitest";
import { resetCatalogForTests } from "@/lib/catalog";
import { asTitle, nameChat } from "@/lib/title";

const model = (id: string, prompt: string, completion = prompt) => ({
  id, name: `Made up: ${id}`, context_length: 200_000, supported_parameters: ["tools"], pricing: { prompt, completion },
});
let sent: { model: string; messages: { content: string }[]; provider: object }[];
let answer: (id: string) => Response;
const says = (content: string) => Response.json({ choices: [{ message: { content } }] });

beforeEach(() => {
  resetCatalogForTests();
  sent = [];
  answer = () => says("Berth costs at the harbour");
  vi.stubGlobal("fetch", async (url: string | Request, init?: RequestInit) => {
    const u = String((url as Request).url ?? url);
    if (u.includes("/models")) return Response.json({ data: [model("small/quick", "0.0000001"), model("big/careful", "0.00001"), model("good/free", "0")] });
    expect(u).toBe("/api/openrouter/chat/completions");
    sent.push(JSON.parse(String(init!.body)));
    return answer(sent.at(-1)!.model);
  });
});
const name = (over = {}) => nameChat({ question: "What did we decide about the berth?", answer: "You decided to renew it.", model: "big/careful", allowTraining: false, ...over });

test.each([
  ["Berth costs at the harbour", "Berth costs at the harbour"],
  ["“Berth costs”.\nIt is about berths.", "Berth costs"],
  ["**Title: berth costs**", "Berth costs"],
  ["Åsas båtplats", "Åsas båtplats"],
  ["Sure! Here is a name that fits the chat you have sent to me", null],
  ["<html><body>502", null],
  ["", null],
  [null, null],
])("%j becomes %j", (said, title) => expect(asTitle(said)).toBe(title));

test("a small model names the chat, and gets only the question and the start of the answer", async () => {
  expect(await name({ answer: "Renewed. ".repeat(400) })).toBe("Berth costs at the harbour");
  expect(sent).toHaveLength(1);
  expect(sent[0].model).toBe("small/quick");
  expect(sent[0].provider).toEqual({ data_collection: "deny" });
  expect(sent[0].messages[1].content.length).toBeLessThan(1_400);
});

test("a chat with a free model never asks one that costs money", async () => {
  await name({ model: "good/free" });
  expect(sent.map((s) => s.model)).toEqual(["good/free"]);
});

test("a model that isn't to be had gives way to the next one", async () => {
  answer = (id) => (id === "small/quick" ? Response.json({}, { status: 404 }) : says("Berth"));
  expect(await name()).toBe("Berth");
  expect(sent.map((s) => s.model)).toEqual(["small/quick", "big/careful"]);
});

test("without credit, a connection or words there is no name, and no error", async () => {
  answer = () => Response.json({}, { status: 402 });
  expect(await name()).toBeNull();
  expect(sent).toHaveLength(1);
  answer = () => {
    throw new TypeError("no network");
  };
  expect(await name()).toBeNull();
  expect(await name({ question: "  " })).toBeNull();
});
