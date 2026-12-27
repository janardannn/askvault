import { expect, test, vi } from "vitest";
import { forOnce } from "@/lib/caching";
import { chooseBestFree, ensureCatalog, findModel, parseCatalog, refreshCatalog, resetCatalogForTests, type BestFreeState, type Uptime } from "@/lib/catalog";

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

test("a list from before pictures is used at first, and fetched again at once", async () => {
  const seeing = raw("a/sees", { architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } });
  const [{ sees: _, efforts: __, ...old }] = parseCatalog([seeing]);
  const best = { ...none, current: "a/sees" };
  const saved = {
    "askvault.catalog.v1": JSON.stringify({ models: [old], fetchedAt: Date.now() }),
    "askvault.bestFree.v1": JSON.stringify({ best, notice: null, refused: {} }),
  } as Record<string, string>;
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, value: string) => void (saved[key] = value) });
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return Response.json({ data: url.includes("/endpoints") ? { endpoints: [] } : [seeing] });
  });
  const lists = () => asked.filter((url) => !url.includes("/endpoints")).length;

  resetCatalogForTests();
  await ensureCatalog();
  expect(findModel("a/sees")?.label).toBe("a/sees");
  await vi.waitFor(() => expect(findModel("a/sees")?.sees).toBe(true));
  expect(lists()).toBe(1);
  // the new list was saved, and is young enough to keep
  await vi.waitFor(() => expect(saved["askvault.catalog.v1"]).toContain('"sees":true'));
  resetCatalogForTests();
  await ensureCatalog();
  await refreshCatalog();
  expect(findModel("a/sees")?.sees).toBe(true);
  expect(lists()).toBe(1);
  vi.unstubAllGlobals();
});

test("a list saved by an earlier version, which says neither, means no", async () => {
  const [{ fixedForm: _, paidStorage: __, ...old }] = parseCatalog([raw("openai/new", { pricing: { prompt: "0.000001", completion: "0.000002" } })]);
  const saved = { "askvault.catalog.v1": JSON.stringify({ models: [old], fetchedAt: Date.now() }) } as Record<string, string>;
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved[key] ?? null, setItem: () => {} });
  vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
  resetCatalogForTests();
  await ensureCatalog();
  expect(findModel("openai/new")?.label).toBe("openai/new");
  expect(findModel("openai/new")?.fixedForm).toBeFalsy();
  expect(forOnce("openai/new")).toEqual({});
  vi.unstubAllGlobals();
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
