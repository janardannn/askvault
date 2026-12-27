/** Keeps search by words as good as it is now, on the made-up notes that `npm run eval` uses. */
import { beforeEach, expect, test, vi } from "vitest";
import { asking, measure, measureKinds, together } from "@/eval/measure";
import { questions, type Kind, type Question } from "@/eval/questions";
import vault from "@/eval/vault";
import { engineFor } from "./engine-fakes";

beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("nothing may use the network here");
  });
});

/** Right note first, right note in the top 10, and the mean reciprocal rank. Raise these when search gets better. */
const NOW: Record<Kind, [first: number, top: number, meanReciprocal: number]> = {
  "exact words": [12, 12, 1],
  dates: [6, 6, 1],
  links: [5, 5, 1],
  // three of these share a common word with some note
  "no answer": [3, 3, 0.5],
  // written so that only search by meaning can find them
  reworded: [0, 0, 0],
  "only its name": [0, 0, 0],
};

test("search by words finds the made-up notes at least as well as it did", async () => {
  const kinds = await measureKinds(asking((await engineFor(vault)).engine), questions);
  expect([...kinds.keys()].sort()).toEqual(Object.keys(NOW).sort());
  for (const [kind, [first, top, reciprocal]] of Object.entries(NOW) as [Kind, (typeof NOW)[Kind]][]) {
    const tally = kinds.get(kind)!;
    const why = `${kind}, not found: ${tally.missed.join(" / ")}`;
    expect(tally.first, why).toBeGreaterThanOrEqual(first);
    expect(tally.top, why).toBeGreaterThanOrEqual(top);
    expect(tally.reciprocal / tally.questions, why).toBeGreaterThanOrEqual(reciprocal);
  }
});

test("the scores count places the way they say", async () => {
  const ask = (kind: Kind, right: string[]): Question => ({ kind, ask: right.join(), right });
  const list = Array.from({ length: 12 }, (_, i) => `${i + 1}.md`);
  const found = () => list;
  const place = (n: number) => ask("exact words", [`${n}.md`]);
  expect(await measure(found, [place(1), place(2), place(4)])).toEqual({ questions: 3, first: 1, top: 3, reciprocal: 1.75, missed: [] });
  expect(await measure(found, [place(10), place(11)])).toMatchObject({ first: 0, top: 1, reciprocal: 0.1, missed: ["11.md"] });
  expect(await measure(found, [ask("exact words", ["9.md", "2.md"])])).toMatchObject({ reciprocal: 0.5 }); // the better of two right ones
  // when the vault doesn't say, finding nothing is right
  expect(await measure(() => [], [ask("no answer", [])])).toMatchObject({ first: 1, missed: [] });
  expect(await measure(found, [ask("no answer", [])])).toMatchObject({ first: 0 });
  const kinds = await measureKinds(found, [place(1), ask("dates", ["2.md"]), ask("no answer", [])]);
  expect(together(kinds)).toMatchObject({ questions: 2, first: 1, top: 2, reciprocal: 1.5 });
});
