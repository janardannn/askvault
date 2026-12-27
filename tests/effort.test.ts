/** How long a model is asked to think, how long its answer may get, and what the request says. */
import { beforeEach, expect, test } from "vitest";
import { refreshCatalog } from "@/lib/catalog";
import { effortFor, effortText, type EffortChoice } from "@/lib/effort";
import { explainError } from "@/lib/errors";
import { repairHistory } from "@/lib/history";
import { checkChat } from "@/lib/storage/records";
import { DEFAULT_SETTINGS, getSettings, saveSettings, type ChatOptions } from "@/lib/settings";
import { ask, script, sent, user } from "./fake-chat";

/* eslint-disable @typescript-eslint/no-explicit-any */
const SOME = "thinks/some"; // off, low, high and extra high, and 8,000 tokens at most
const PLAIN = "small/model";
beforeEach(async () => {
  script({ text: "ok" });
  await refreshCatalog(true);
});
const choose = (effort: EffortChoice, length: ChatOptions["length"] = 0, model = SOME) => ({
  getModel: () => model, getEffort: () => effort, getOptions: () => ({ ...DEFAULT_SETTINGS.chat, length }),
});

test("a model gets the closest level it has", () => {
  const got = (choice: EffortChoice) => effortFor(SOME, choice);
  expect([got("usual"), got("none"), got("minimal"), got("low"), got("medium"), got("high"), got("max")]).toEqual([null, "none", "low", "low", "low", "high", "xhigh"]);
  expect(effortFor(PLAIN, "high")).toBeNull();
  expect(effortFor("gone/model", "high")).toBeNull();
});

test("a model that can't stop thinking gets its lowest level", async () => {
  const { stubOpenRouter, freeModel, sse } = await import("./helpers");
  stubOpenRouter([freeModel("a/must", "A: Must", { reasoning: { supported_efforts: ["high", "medium", "none"], mandatory: true } })], () => sse(""));
  await refreshCatalog(true);
  expect(effortFor("a/must", "none")).toBe("medium");
  expect(effortText("a/must", "none")).toBe("Must can’t stop thinking altogether, so it uses Medium, its lowest level.");
});

test("what a choice means is said for the model", () => {
  expect(effortText(SOME, "usual")).toContain("Its usual level is High");
  expect(effortText(SOME, "max")).toContain("doesn’t have Max, so it uses Extra high");
  expect(effortText(SOME, "none")).toContain("without thinking first");
  expect(effortText(PLAIN, "high")).toContain("no levels to choose from");
});

test("only what was chosen is sent, and only to a model that has levels", async () => {
  await ask([user("q", "a")], choose("usual"));
  await ask([user("q", "a")], choose("max"));
  await ask([user("q", "a")], choose("none"));
  await ask([user("q", "a")], choose("high", 0, PLAIN));
  expect(sent.map((r) => r.reasoning)).toEqual([undefined, { effort: "xhigh" }, { effort: "none" }, undefined]);
  expect(sent.every((r) => !("max_tokens" in r))).toBe(true);
});

test("a level holds for every step of an answer", async () => {
  script({ calls: [["search_notes", { query: "launch" }]] }, { text: "Spring." });
  const reply = await ask([user("q", "When?")], choose("high"));
  expect(sent.map((r) => r.reasoning)).toEqual([{ effort: "high" }, { effort: "high" }]);
  expect(reply.metadata.effort).toBe("high");
});

test("a limit is sent unless the model can't write that much anyway", async () => {
  await ask([user("q", "a")], choose("usual", 4_000));
  await ask([user("q", "a")], choose("usual", 16_000));
  await ask([user("q", "a")], choose("usual", 16_000, PLAIN));
  expect(sent.map((r) => r.max_tokens)).toEqual([4_000, undefined, 16_000]);
});

test("an answer that was cut off says whose limit it was", async () => {
  script({ text: "The launch is", finish: "length" });
  expect((await ask([user("q", "a")], choose("usual", 4_000))).metadata.cut).toBe("limit");
  expect((await ask([user("q", "a")], choose("usual"))).metadata.cut).toBe("model");
  script({ text: "Done." });
  expect((await ask([user("q", "a")], choose("usual", 4_000))).metadata.cut).toBeUndefined();
});

test("an answer that runs out of room while it looks something up ends there, and says so", async () => {
  script({ calls: [["search_notes", { query: "launch" }]], finish: "length" }, { text: "Spring." });
  const reply = await ask([user("q", "a")], choose("usual", 4_000));
  expect(sent).toHaveLength(1);
  expect(reply.metadata.cut).toBe("limit");
});

test("an answer that was all thinking stays in the chat, but isn't sent back", async () => {
  script({ reasoning: [{ type: "reasoning.text", text: "Hm, let me see", format: "anthropic-claude-v1", index: 0 }], finish: "length" }, { text: "Spring." });
  const question = user("q", "When?");
  const reply = await ask([question], choose("high", 4_000));
  expect(repairHistory([question, reply])).toHaveLength(2);
  // some models don't show their thoughts, which leaves nothing but the note about it
  const silent = { ...reply, parts: [{ type: "step-start" }] };
  expect(repairHistory([question, silent])).toHaveLength(2);
  expect(repairHistory([question, { ...silent, metadata: {} }])).toHaveLength(1);
  for (const answer of [reply, silent]) {
    await ask([question, answer, user("q2", "And now?")], choose("high", 4_000));
    expect(sent.at(-1).messages.map((m: any) => m.role)).toEqual(["system", "user", "user"]);
  }
});

test("an answer cut off while thinking after a lookup isn't sent back with an empty message", async () => {
  const thought = { type: "reasoning.text", text: "Hm", format: "unknown", index: 0 };
  script({ reasoning: [thought], calls: [["search_notes", { query: "launch" }]] }, { reasoning: [thought], finish: "length" }, { text: "Spring." });
  const question = user("q", "When?");
  const reply = await ask([question], choose("high", 4_000));
  await ask([question, reply, user("q2", "Go on")], choose("high", 4_000));
  const [, ...said] = sent.at(-1).messages;
  expect(said.map((m: any) => m.role)).toEqual(["user", "assistant", "tool", "assistant", "user"]);
  expect(said[3].content).toContain("cut off");
});

test("settings keep a level that is known, and only that", () => {
  const saved: Record<string, string> = {};
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => void (saved[k] = v) } });
  saveSettings({ effort: "high" });
  expect(getSettings().effort).toBe("high");
  saveSettings({ effort: "warp" as never });
  expect(getSettings().effort).toBe("usual");
  expect(getSettings().chat.length).toBe(0);
});

test("a chat with a level that this version doesn't know is still a chat", () => {
  const chat = { id: "c", title: "T", model: "m", vaultLabel: "V", createdAt: 1, updatedAt: 1, messages: [] };
  expect(checkChat({ ...chat, effort: "warp" })).toBeTruthy();
  expect(checkChat({ ...chat, effort: 4 })).toBeNull();
});

test("too little credit for a long answer isn't called no credit", () => {
  const err = { statusCode: 402, responseBody: JSON.stringify({ error: { message: "This request requires more credits, or fewer max_tokens. You requested up to 64000 tokens, but can only afford 900." } }) };
  expect(explainError(err, SOME)).toContain("“Longest answer” under Settings, Advanced");
});
