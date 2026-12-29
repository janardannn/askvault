import { expect, test, vi } from "vitest";
import { apply, EMPTY, type Step } from "@/lib/memory/graph";
import { Meaning, type Embed } from "@/lib/memory/meaning";

const cfg = { model: "m", providers: ["openai"], allowTraining: false } as never;
const SUBJECTS = [["knee", "jog", "run"], ["boat", "sail"], ["tax", "money"]];
/** Close when they are about the same subject, whatever the words. */
const vector = (text: string) => [...SUBJECTS.map((s) => (s.some((w) => text.toLowerCase().includes(w)) ? 1 : 0)), 0.3];
const titles = ["Knee hurts", "Long run on Sundays", "Boat needs paint", "Sail to Bergen", "Tax is due", "Saves money", "Loves octopuses", "Reads Calvino", "Sleeps badly", "Works at the port"];
const graph = apply(EMPTY, titles.map((title, i): Step => ({ do: "add", id: `n${i}`, kind: "theme", title })), null);
const embedder = () => vi.fn<Embed>(async (_cfg, texts) => texts().map(vector));

test("what is close in meaning is found without a word in common", async () => {
  const embed = embedder();
  const meaning = new Meaning(embed, () => cfg);
  expect((await meaning.closeTo(graph, "Can I jog tomorrow?")).sort()).toEqual(["n0", "n1"]);
  expect(embed).toHaveBeenCalledTimes(2);
  embed.mockClear();
  await meaning.closeTo(graph, "And sail?"); // only the question is new
  expect(embed.mock.calls.map((c) => c[1]())).toEqual([["And sail?"]]);
  const more = apply(graph, [{ do: "change", id: "n6", text: "Since a trip by boat." }], null);
  embed.mockClear();
  expect(await meaning.closeTo(more, "sail")).toContain("n6");
  expect(embed.mock.calls.flatMap((c) => c[1]())).toEqual(expect.arrayContaining(["Loves octopuses. Since a trip by boat."]));
});

test("nothing is sent while search by meaning is off", async () => {
  const embed = embedder();
  expect(await new Meaning(embed, () => null).closeTo(graph, "jog")).toEqual([]);
  expect(embed).not.toHaveBeenCalled();
});

test("a failure or a slow company never holds up an answer", async () => {
  expect(await new Meaning(async () => { throw new Error("busy"); }, () => cfg).closeTo(graph, "jog")).toEqual([]);
  const start = Date.now();
  expect(await new Meaning(() => new Promise(() => {}), () => cfg).closeTo(graph, "jog")).toEqual([]);
  expect(Date.now() - start).toBeLessThan(2_500);
});
