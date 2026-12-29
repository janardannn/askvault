// @vitest-environment jsdom
/** Settings and other small things on the desk: what is saved, what isn't known, and two changes at once. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAgentConfig, saveAgentConfig } from "@/lib/agent-config";
import { setDesk } from "@/lib/desk";
import { addPrompt, BUILT_IN, loadPrompts, ownPrompts, showBuiltIn } from "@/lib/prompts";
import {
  DEFAULT_MODEL, engineConfig, excludedAnywhere, excludedIn, followOthers, getSettings, leaveOut, loadModel, meaningIsOn, saveModel, saveSettings,
} from "@/lib/settings";
import { byField, kept, stored } from "@/lib/use-stored";
import { allSaved, browserOn, startDesk, stopDesk, type FakeServer } from "./fake-server";

let server: FakeServer;
beforeEach(async () => {
  ({ server } = await startDesk());
});
afterEach(async () => {
  await stopDesk();
  localStorage.clear();
});

describe("what isn't loaded", () => {
  it("is never taken for nothing left out", async () => {
    leaveOut("v1", ["Private"]);
    await allSaved();
    await stopDesk();
    expect(getSettings().allowTraining).toBe(false);
    expect(meaningIsOn(getSettings(), "v1")).toBe(false);
    for (const settings of [getSettings(), { ...getSettings() }]) {
      expect(() => excludedIn(settings, "v1")).toThrow("aren't loaded");
      expect(() => excludedAnywhere(settings)).toThrow("aren't loaded");
      expect(() => engineConfig(settings, "k", "v1")).toThrow("aren't loaded");
    }
    await startDesk(server);
    expect(excludedIn(getSettings(), "v1")).toEqual(["Private"]);
  });

  it("can't be changed", async () => {
    await stopDesk();
    expect(() => saveSettings({ allowTraining: true })).toThrow("aren't loaded");
    expect(() => leaveOut("v1", [])).toThrow("aren't loaded");
    expect(() => followOthers("v1", [{ from: "v2", folder: "Private" }])).toThrow("aren't loaded");
    expect(() => addPrompt("Plan", "x")).toThrow("aren't loaded");
    expect(() => saveAgentConfig({ presets: [], custom: "" })).toThrow("aren't loaded");
    expect(server.saves).toEqual([]);
  });

  it("is the same when the server has settings it can't open", async () => {
    leaveOut("v1", ["Private"]);
    await allSaved();
    server.damaged.add("setting/settings");
    await startDesk(server);
    const saves = server.saves.length;
    expect(() => excludedIn(getSettings(), "v1")).toThrow();
    expect(() => saveSettings({ allowTraining: true })).toThrow("damaged");
    await allSaved();
    expect(server.saves).toHaveLength(saves);
    expect(server.data("setting", "settings").excluded).toEqual({ v1: ["Private"] });
  });

  it("isn't the same as settings nobody has saved yet", () => {
    expect(excludedIn(getSettings(), "v1")).toEqual([]);
    expect(excludedAnywhere(getSettings())).toEqual([]);
    expect(loadModel()).toBe(DEFAULT_MODEL);
  });
});

describe("saving", () => {
  it("counts at once, tells whoever follows, and is there in another browser", async () => {
    const small = stored("small", (saved) => (typeof saved === "string" ? saved : "none"));
    const heard = vi.fn();
    const off = small.subscribe(heard);
    small.set("one");
    expect(small.get()).toBe("one");
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    small.set("two");
    expect(heard).toHaveBeenCalledTimes(1);
    saveModel("a/b");
    await allSaved();
    expect(localStorage).toHaveLength(0);
    await startDesk(server);
    expect(small.get()).toBe("two");
    expect(loadModel()).toBe("a/b");
  });

  it("gives the same object until something changes, and follows the next desk", async () => {
    saveSettings({ effort: "high" });
    expect(getSettings()).toBe(getSettings());
    const small = stored("small", (saved) => saved ?? "none");
    const heard = vi.fn();
    const off = small.subscribe(heard);
    setDesk(null);
    expect(heard).toHaveBeenCalledTimes(1);
    const next = await startDesk();
    heard.mockClear();
    await next.desk.change("setting", "small", () => "elsewhere");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(small.get()).toBe("elsewhere");
    off();
  });
});

describe("changed in two browsers at once", () => {
  /** What another browser saves, before this one has heard of it. */
  const elsewhere = (id: string, change: (now: never) => unknown) => server.put("setting", id, change(server.data("setting", id) as never));
  type Saved = ReturnType<typeof getSettings>;

  beforeEach(async () => {
    saveSettings({ excluded: { v1: ["Private", "Old"] }, effort: "low" });
    await allSaved();
  });

  it("keeps both, field by field", async () => {
    elsewhere("settings", (now: Saved) => ({ ...now, effort: "high", chat: { ...now.chat, steps: 32 } }));
    saveSettings((now) => ({ allowTraining: true, chat: { ...now.chat, matches: 16 } }));
    await allSaved();
    expect(getSettings()).toMatchObject({ allowTraining: true, effort: "high", chat: { steps: 32, matches: 16 }, excluded: { v1: ["Private", "Old"] } });
    expect(server.data("setting", "settings")).toEqual(getSettings());
  });

  it("joins the folders that are left out, so none gets lost", async () => {
    elsewhere("settings", (now: Saved) => ({ ...now, excluded: { v1: ["Private", "Old", "Health"], v2: ["Diary"] } }));
    leaveOut("v1", ["Private", "Money"]); // "Old" isn't left out any more here, but it changed there as well
    leaveOut("v3", ["Drafts"]);
    await allSaved();
    const { excluded } = getSettings();
    expect(Object.fromEntries(Object.entries(excluded).map(([id, list]) => [id, [...list].sort()]))).toEqual({
      v1: ["Health", "Money", "Old", "Private"], v2: ["Diary"], v3: ["Drafts"],
    });
  });

  it("takes over a choice that only one of them made, also when it is a shorter list", async () => {
    elsewhere("settings", (now: Saved) => ({ ...now, effort: "high" }));
    leaveOut("v1", ["Private"]);
    await allSaved();
    expect(getSettings()).toMatchObject({ effort: "high", excluded: { v1: ["Private"] } });
  });

  it("never mixes two agreements into one that nobody gave", async () => {
    const yes = (model: string, providers: string[]) => ({ enabled: true, model, vaultId: "v1", providers });
    elsewhere("settings", (now: Saved) => ({ ...now, meaning: yes("other/model", ["there"]) }));
    saveSettings((now) => ({ meaning: yes(now.meaning.model, ["here"]) }));
    await allSaved();
    expect(getSettings().meaning).toEqual(yes("openai/text-embedding-3-small", ["here"]));
  });

  it("keeps the folders when the settings were deleted elsewhere", async () => {
    server.delete("setting", "settings");
    saveSettings({ effort: "high" });
    await allSaved();
    expect(server.data("setting", "settings")).toMatchObject({ effort: "high", excluded: { v1: ["Private", "Old"] } });
  });

  it("keeps the prompts of both, and what both hid", async () => {
    addPrompt("Shared", "1");
    await allSaved();
    const other = await browserOn(server);
    const { desk } = await import("@/lib/desk");
    const mine = desk();
    setDesk(other);
    addPrompt("There", "2");
    showBuiltIn(BUILT_IN[0].id, false);
    await allSaved(other);
    setDesk(mine);
    addPrompt("Here", "3");
    await allSaved(mine);
    expect(ownPrompts(loadPrompts()).map((p) => p.name).sort()).toEqual(["Here", "Shared", "There"]);
    expect(loadPrompts().hidden).toEqual([BUILT_IN[0].id]);
    await other.close();
  });

  it("keeps both halves of how the assistant should answer", async () => {
    saveAgentConfig({ presets: ["terse"], custom: "" });
    await allSaved();
    elsewhere("assistant", (now: object) => ({ ...now, custom: "In Dutch" }));
    saveAgentConfig({ presets: ["terse", "coach"], custom: "" });
    await allSaved();
    expect(loadAgentConfig()).toEqual({ presets: ["terse", "coach"], custom: "In Dutch" });
  });
});

describe("byField", () => {
  const merge = byField<Record<string, unknown>>({ join: ["lists"], whole: ["one"] });

  it("is quiet about what is equal, and takes what only one of them changed", () => {
    expect(merge({ a: 1, b: 1, c: 1 }, { a: 1, b: 2, c: 1 }, { a: 1, b: 1, c: 3 })).toEqual({ a: 1, b: 2, c: 3 });
    expect(merge({ a: 1, b: 1 }, { a: 1 }, { a: 1, b: 1, c: 1 })).toEqual({ a: 1, c: 1 }); // removed here, added there
  });

  it("goes one level down, and no further", () => {
    expect(merge({ r: {} }, { r: { x: { p: 1 } } }, { r: { x: { q: 1 }, y: 1 } })).toEqual({ r: { x: { p: 1 }, y: 1 } });
    expect(merge({ lists: { v: ["a"] } }, { lists: { v: ["b"] } }, { lists: { v: ["a", "c"] } })).toEqual({ lists: { v: ["a", "c", "b"] } });
    expect(merge({ one: { a: 1, b: 1 } }, { one: { a: 2, b: 1 } }, { one: { a: 1, b: 2 } })).toEqual({ one: { a: 2, b: 1 } });
  });
});

it("`kept` stays in this browser, and makes sense of anything", () => {
  const look = kept("askvault.look", (saved) => ({ wide: false, ...(saved as object) }));
  expect(look.get()).toEqual({ wide: false });
  look.set({ wide: true });
  expect(look.get()).toEqual({ wide: true });
  localStorage.setItem("askvault.look", "{half");
  expect(look.get()).toEqual({ wide: false });
  expect(server.saves).toEqual([]);
});
