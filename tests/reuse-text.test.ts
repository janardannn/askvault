import { afterEach, expect, test, vi } from "vitest";
import { reuseText } from "@/app/lib/reuse-text";
import { loadModels } from "./analysis-fakes";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the screen says what each model does with the choice", async () => {
  const paid = { prompt: "0.000001", completion: "0.000002" };
  await loadModels(
    { id: "anthropic/claude", ...paid }, { id: "openai/new", ...paid, storing: "0.00000125" }, { id: "openai/old", ...paid },
    { id: "qwen/new", ...paid, storing: "0.00000125" }, { id: "some/free", prompt: "0", completion: "0" },
  );
  expect(reuseText("anthropic/claude", "short")).toMatch(/holds it for 5 minutes.*25% more/);
  expect(reuseText("anthropic/claude", "long")).toMatch(/holds it for 1 hour.*twice as much/);
  expect(reuseText("anthropic/claude", "off")).toMatch(/not to hold it/);
  expect(reuseText("openai/new", "short")).toMatch(/30 minutes.*25% more/);
  expect(reuseText("openai/new", "long")).toMatch(/12 hours.*2\.5 times/);
  expect(reuseText("qwen/new", "long")).toMatch(/5 minutes.*no longer option/);
  for (const reuse of ["off", "short", "long"] as const) {
    expect(reuseText("openai/old", reuse)).toMatch(/decides by itself/);
    expect(reuseText("some/free", reuse)).toMatch(/nothing to save/);
  }
});
