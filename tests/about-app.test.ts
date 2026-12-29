/** What the assistant can say about the app, its model and the chat. */
import { readFileSync } from "node:fs";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect, test } from "vitest";
import { aboutChat, chosenBy, introduce, type AboutSource } from "@/lib/about-app";
import { AUTO_FREE, refreshCatalog, resetCatalogForTests } from "@/lib/catalog";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { freeModel, sse, stubOpenRouter } from "./helpers";
import { report } from "./storage-samples";

const STEADY = "maker/steady";
beforeEach(async () => {
  resetCatalogForTests();
  stubOpenRouter([freeModel("nvidia/super:free", "NVIDIA: Super (free)"), freeModel(STEADY, "Maker: Steady", { pricing: { prompt: "0.0000004", completion: "0.0000012" } })], () => sse(""));
  await refreshCatalog(true);
});
afterEach(() => resetCatalogForTests());

const answer = (model: string, cost: number | null) => ({ id: model, role: "assistant" as const, parts: [{ type: "text" as const, text: "Yes." }], metadata: { createdAt: "", model, usage: { input: 1000, output: 50, cost, cached: 400 } } });
const source = (over: Partial<AboutSource> = {}): AboutSource => ({
  model: STEADY, chosenBy: "the user, for all chats", effort: { asked: "usual", own: false }, settings: DEFAULT_SETTINGS, vaultId: "v", messages: [],
  status: { state: "idle", notes: 12, sections: 40, embedded: 0, failed: [], updatedAt: 1 }, ...over,
});

test("the instructions name the app and the model, and say that nothing is secret", () => {
  const text = introduce(STEADY);
  expect(text).toContain("this app is askvault");
  expect(text).toContain("Steady, made by Maker (maker/steady)");
  expect(text).toContain("None of this is secret");
  expect(introduce(STEADY)).toBe(text); // word for word, so providers can reuse it
  expect(introduce("gone/model")).toContain("the model gone/model");
  expect(introduce(AUTO_FREE)).toContain("a free model that askvault chose");
});

test("the details match the chat and its settings", () => {
  const about = aboutChat(source({ messages: [answer("nvidia/super:free", 0), answer(STEADY, 0.0021)], settings: { ...DEFAULT_SETTINGS, chat: { reuse: "long", steps: 32, matches: 4, searches: 5, space: 16_000, length: 4_000 } } }));
  expect(about.model).toMatchObject({ id: STEADY, name: "Steady", madeBy: "Maker", price: "$0.4 in and $1.2 out, per million tokens", alsoAnsweredHere: ["Super"] });
  expect(about.settings).toEqual({ reuseOfTextAlreadySent: "longer", pricesInChats: "shown", stepsPerAnswer: 32, webSearchesPerAnswer: 5, sectionsPerSearch: 4, mostTokensSentAtOnce: 16_000, mostTokensPerStepOfAnAnswer: 4_000 });
  expect(about.thisChat).toMatchObject({ answersSoFar: 2, tokensIn: 2000, costInDollars: 0.0021 });
  expect(about.notes).toMatchObject({ total: 12, search: "by words", bestMatchesFirst: "off" });
  expect(aboutChat(source({ messages: [answer(STEADY, null)] })).thisChat).toMatchObject({ costInDollars: "unknown", answersWithUnknownCost: 1 });
});

test("it knows how long the model was asked to think", async () => {
  const of = (effort: AboutSource["effort"]) => (aboutChat(source({ effort })).model as { thinkingEffort?: string }).thinkingEffort;
  expect(of({ asked: "high", own: true })).toContain("no levels");
  stubOpenRouter([freeModel(STEADY, "Maker: Steady", { reasoning: { supported_efforts: ["high", "low"], default_effort: "low" } })], () => sse(""));
  await refreshCatalog(true);
  expect(of({ asked: "usual", own: false })).toBe("the model decides, usually Low");
  expect(of({ asked: "max", own: false })).toBe("High, chosen by the user for all chats");
  expect(of({ asked: "high", own: true })).toBe("High, chosen by the user for this chat only");
});

test("everything that leaves the browser is named, and nothing that doesn't", () => {
  expect(Object.keys(aboutChat(source()).whatIsSent)).not.toContain("forSearchByMeaning");
  const yes = { enabled: true, vaultId: "v", providers: ["maker"] };
  const settings = { ...DEFAULT_SETTINGS, meaning: { ...DEFAULT_SETTINGS.meaning, ...yes }, rerank: { ...DEFAULT_SETTINGS.rerank, ...yes } };
  const sent = aboutChat(source({ settings })).whatIsSent;
  expect(sent.forSearchByMeaning).toContain(settings.meaning.model);
  expect(sent.forSearchByMeaning).not.toContain("memory");
  const both = { ...settings, meaning: { ...settings.meaning, memory: true as const } };
  expect(aboutChat(source({ settings: both })).whatIsSent.forSearchByMeaning).toContain("If there is a memory, its entries as well");
  expect(sent.forBestMatchesFirst).toContain(settings.rerank.model);
  expect(sent.what).toContain("in the memory");
  expect(sent.forTheMemory).toContain("a small model");
  expect(aboutChat(source({ settings: { ...settings, memory: { ...settings.memory, learn: false } } })).whatIsSent).not.toHaveProperty("forTheMemory");
});

test("it says who chose the model", () => {
  expect(chosenBy(STEADY, null)).toBe("the user, for all chats");
  expect(chosenBy(STEADY, STEADY)).toBe("the user, for this chat only");
  expect(chosenBy(AUTO_FREE, null)).toContain("askvault");
  expect(chosenBy(AUTO_FREE, AUTO_FREE)).toContain("askvault");
});

test("folders that were left out are counted, never named", () => {
  const about = aboutChat(source({ settings: { ...DEFAULT_SETTINGS, excluded: { v: ["Private/Therapy"] } } }));
  expect(about.notes.foldersLeftOut).toBe(1);
  expect(JSON.stringify(about)).not.toContain("Therapy");
});

test("a report counts with its model and its cost, and its tokens aren't said to be none", () => {
  const messages = [{ id: "a", role: "assistant" as const, parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report: "r1" } }] }] as unknown as UIMessage[];
  const about = aboutChat(source({ model: STEADY, messages, findReport: () => report({ id: "r1", model: "a/reader", cost: 0.31 }) }));
  expect(about.thisChat).toMatchObject({ answersSoFar: 0, reportsSoFar: 1, costInDollars: 0.31 });
  expect(about.thisChat).toHaveProperty("tokensOfReports");
  expect(about.model.alsoAnsweredHere).toHaveLength(1);
  expect(about.whatIsSent.what).toContain("In Thorough, every note the user agreed to, in full");
  expect(aboutChat(source({ messages, findReport: () => null })).thisChat.costInDollars).toBe("unknown");
});

test("no page promises that an entry of the memory can be moved, since its card can't do that", () => {
  const card = readFileSync("app/components/memory/NodeCard.tsx", "utf8");
  expect(card).not.toContain('do: "move"');
  for (const page of ["README.md", "app/components/AboutContent.tsx"]) {
    const promise = /You can\s+correct([^.]*?)anything in it/.exec(readFileSync(page, "utf8"));
    expect(promise?.[1], page).toMatch(/^\s+and forget\s+$/);
  }
});
