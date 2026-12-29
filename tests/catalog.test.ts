import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forOnce } from "@/lib/caching";
import {
  chooseBestFree, dismissNotice, ensureCatalog, findModel, getCatalogState, markRefused, parseCatalog, refreshCatalog, resetCatalogForTests, type BestFreeState, type Uptime,
} from "@/lib/catalog";
import { allSaved, startDesk, stopDesk, type FakeServer } from "./fake-server";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-27T00:00:00Z");
const raw = (id: string, o: Record<string, unknown> = {}) => ({
  id, name: `Maker: ${id}`, context_length: 128_000, pricing: { prompt: "0", completion: "0" },
  architecture: { output_modalities: ["text"] }, expiration_date: null, ...o,
});
const up: Uptime = { day: 100, recent: 100 };
const none: BestFreeState = { current: null, challenger: null, challengerSince: null };
const on = (current: string): BestFreeState => ({ ...none, current });

test("hides duplicate variants, aliases and models that don't answer in text", () => {
  const models = parseCatalog([
    raw("a/one"), raw("a/one:batch"), raw("a/one:tee"), raw("~a/latest"), raw("openrouter/auto"),
    raw("a/one:free"), raw("a/draws", { architecture: { output_modalities: ["image"] } }),
  ]);
  expect(models.map((m) => m.id)).toEqual(["a/one", "a/one:free"]);
});

test("prices are per million tokens and set the tier", () => {
  const [cheap, dear] = parseCatalog([
    raw("a/cheap", { pricing: { prompt: "0.000003", completion: "0.000005" } }),
    raw("a/dear", { pricing: { prompt: "0.000003", completion: "0.0000051" } }),
  ]);
  expect([cheap.inCost, cheap.outCost, cheap.tier, dear.tier]).toEqual([3, 5, "affordable", "premium"]);
});

test("which models take a schema, and which charge for keeping a prompt, comes from the list", () => {
  const priced = (input_cache_write?: string) => ({ pricing: { prompt: "0.000001", completion: "0.000002", input_cache_write } });
  const models = parseCatalog([
    raw("a/both", { ...priced("0.00000125"), supported_parameters: ["tools", "structured_outputs"] }),
    raw("a/json", { ...priced("0"), supported_parameters: ["tools", "response_format"] }),
    raw("a/silent", priced()),
  ]);
  expect(models.map((m) => [m.fixedForm, m.paidStorage])).toEqual([[true, true], [false, false], [false, false]]);
});

test("which models can look at pictures comes from the list", () => {
  const takes = (...input_modalities: string[]) => ({ architecture: { input_modalities, output_modalities: ["text"] } });
  const models = parseCatalog([raw("a/sees", takes("text", "image")), raw("a/reads", takes("text", "file")), raw("a/silent")]);
  expect(models.map((m) => m.sees)).toEqual([true, false, false]);
});

test("the levels of thinking come from the list, from least to most", () => {
  const thinks = (reasoning: unknown) => parseCatalog([raw("a/b", { reasoning })])[0];
  expect(thinks({ supported_efforts: ["high", "medium", "low", "none"], default_effort: "medium" })).toMatchObject({ efforts: ["none", "low", "medium", "high"], usualEffort: "medium" });
  // it can't be switched off, whatever the list says
  expect(thinks({ supported_efforts: ["high", "low", "none"], mandatory: true }).efforts).toEqual(["low", "high"]);
  // null stands for all, and one level is no choice
  expect(thinks({ supported_efforts: null }).efforts).toHaveLength(7);
  for (const none of [undefined, {}, { mandatory: true }, { supported_efforts: ["high"] }, { supported_efforts: "high" }, { supported_efforts: ["warp", 9] }]) expect(thinks(none).efforts).toEqual([]);
  expect(thinks({ supported_efforts: ["high", "low"], default_effort: "warp" }).usualEffort).toBeUndefined();
});

test("the longest answer comes from the list, when it says so", () => {
  const longest = (top_provider: unknown) => parseCatalog([raw("a/b", { top_provider })])[0].longest;
  expect([longest({ max_completion_tokens: 8000 }), longest({ max_completion_tokens: null }), longest(undefined)]).toEqual([8000, undefined, undefined]);
});

describe("the list and Best free, as they are saved", () => {
  const free = [raw("a/new:free"), raw("a/old:free")];
  let asked: string[];
  let list: object[] | null;
  const saved = (server: FakeServer) => server.data("setting", "best-free");
  const best = () => getCatalogState().best.current;

  beforeEach(async () => {
    asked = [];
    list = free;
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      if (!list) throw new TypeError("Failed to fetch");
      return Response.json({ data: url === "/api/models" ? list : { endpoints: [{ uptime_last_1d: 100, uptime_last_30m: 100 }] } });
    });
    resetCatalogForTests();
  });
  afterEach(async () => {
    await stopDesk();
    vi.unstubAllGlobals();
  });

  test("the list comes from the askvault server and isn't saved, but the choice is", async () => {
    const { server } = await startDesk();
    await refreshCatalog();
    await allSaved();
    expect(asked.sort()).toEqual(["/api/models", "/api/models/a/new:free", "/api/models/a/old:free"]);
    expect(saved(server)).toMatchObject({ best: { current: "a/new:free" }, notice: null });
    expect(server.ids("setting")).toEqual(["best-free"]);
    // looking again changes nothing, so nothing is saved
    await refreshCatalog(true);
    await allSaved();
    expect(server.saves).toHaveLength(1);
  });

  test("another browser goes on with the same model, and hears of a change", async () => {
    const { server } = await startDesk();
    server.put("setting", "best-free", { best: { ...none, current: "a/old:free" }, notice: null, refused: {} });
    await startDesk(server);
    expect(best()).toBe("a/old:free");
    await refreshCatalog();
    expect(best()).toBe("a/old:free"); // the other one has to lead for three days first
    expect(await markRefused("a/old:free")).toBe("a/new:free");
    await allSaved();
    expect(saved(server)).toMatchObject({ best: { current: "a/new:free" }, notice: { from: "a/old:free", reason: "refused" }, refused: { "a/old:free": expect.any(Number) } });
    resetCatalogForTests();
    await startDesk(server);
    expect(getCatalogState().notice).toMatchObject({ to: "a/new:free" });
    dismissNotice();
    await allSaved();
    expect(saved(server).notice).toBeNull();
  });

  test("nobody goes on with the choice of the person before them", async () => {
    await startDesk();
    await refreshCatalog();
    expect(best()).toBe("a/new:free");
    await stopDesk();
    expect(best()).toBeNull();
  });

  test("without a connection the last list stays, and it says so", async () => {
    await startDesk();
    await ensureCatalog();
    list = null;
    await refreshCatalog(true);
    expect(findModel("a/new:free")).toBeDefined();
    expect(getCatalogState().failed).toBe(true);
  });

  test("a model the list says little about can do little", async () => {
    list = [raw("openai/new", { pricing: { prompt: "0.000001", completion: "0.000002" } })];
    await ensureCatalog();
    expect(findModel("openai/new")?.fixedForm).toBeFalsy();
    expect(forOnce("openai/new")).toEqual({});
  });
});

test("the most used free model is skipped when down, expiring, or too small", () => {
  const models = parseCatalog([
    raw("a/down:free"), raw("a/expiring:free", { expiration_date: "2027-01-05" }),
    raw("a/small:free", { context_length: 32_000 }), raw("a/good:free"), raw("a/later:free"),
  ]);
  const uptime = { "a/down:free": { day: 13, recent: 0 }, "a/expiring:free": up, "a/small:free": up, "a/good:free": up, "a/later:free": up };
  expect(chooseBestFree(models, uptime, none, NOW).state.current).toBe("a/good:free");
});

test("a model that stops working is replaced, with the reason", () => {
  const models = parseCatalog([raw("a/new:free"), raw("a/old:free")]);
  const down = chooseBestFree(models, { "a/new:free": up, "a/old:free": { day: 50, recent: 0 } }, on("a/old:free"), NOW);
  expect(down.change).toEqual({ from: "a/old:free", to: "a/new:free", reason: "down" });
  const gone = chooseBestFree(models, { "a/new:free": up }, on("a/removed:free"), NOW);
  expect(gone.change?.reason).toBe("gone");
  const refused = chooseBestFree(models, { "a/new:free": up, "a/old:free": up }, on("a/new:free"), NOW, new Set(["a/new:free"]));
  expect(refused.change).toEqual({ from: "a/new:free", to: "a/old:free", reason: "refused" });
});

test("a working model is replaced only after another has led for three days", () => {
  const models = parseCatalog([raw("a/new:free"), raw("a/old:free")]);
  const uptime = { "a/new:free": up, "a/old:free": up };
  const first = chooseBestFree(models, uptime, on("a/old:free"), NOW);
  expect(first.change).toBeNull();
  const second = chooseBestFree(models, uptime, first.state, NOW + 2 * DAY);
  expect(second.change).toBeNull();
  const third = chooseBestFree(models, uptime, second.state, NOW + 3 * DAY);
  expect(third.change).toEqual({ from: "a/old:free", to: "a/new:free", reason: "better" });
});

test("missing uptime data never drops the current model", () => {
  const models = parseCatalog([raw("a/new:free"), raw("a/old:free")]);
  expect(chooseBestFree(models, {}, on("a/old:free"), NOW).change).toBeNull();
  expect(chooseBestFree([], {}, on("a/old:free"), NOW).state.current).toBe("a/old:free");
});
