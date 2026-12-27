/** Counts how often a kind of search finds the right note. Used by `npm run eval` and by the normal tests. */

import type { EngineCore } from "@/lib/engine/core";
import type { Kind, Question } from "./questions";

/** Paths, best first. */
export type Method = (q: Question) => string[] | Promise<string[]>;

export const TOP = 10;

/** Sums over a group of questions. */
export interface Tally {
  questions: number;
  /** The right note came first. When the vault doesn't say, finding nothing is right. */
  first: number;
  /** The right note was in the top 10. */
  top: number;
  /** 1 for the first place, 1/2 for the second and so on, 0 below the top 10. Its mean is the mean reciprocal rank. */
  reciprocal: number;
  missed: string[];
}

/** Asks an engine the way the assistant's tools do. */
export const asking =
  (engine: EngineCore, rerank = false): Method =>
  async (q) =>
    q.from
      ? (await engine.related(q.from, TOP)).map((n) => n.path)
      : [...new Set((await engine.search(q.ask, { filters: q.filters, limit: 1000, rerank })).map((h) => h.path))];

export async function measure(search: Method, questions: Question[]): Promise<Tally> {
  const tally: Tally = { questions: questions.length, first: 0, top: 0, reciprocal: 0, missed: [] };
  for (const q of questions) {
    const found = await search(q);
    const at = q.right.length ? found.slice(0, TOP).findIndex((p) => q.right.includes(p)) : found.length ? -1 : 0;
    if (at < 0) tally.missed.push(q.ask);
    else {
      tally.first += at === 0 ? 1 : 0;
      tally.top++;
      tally.reciprocal += 1 / (at + 1);
    }
  }
  return tally;
}

export async function measureKinds(search: Method, questions: Question[]): Promise<Map<Kind, Tally>> {
  const kinds = new Map<Kind, Tally>();
  for (const kind of new Set(questions.map((q) => q.kind))) kinds.set(kind, await measure(search, questions.filter((q) => q.kind === kind)));
  return kinds;
}

/** All questions the vault has an answer to. */
export function together(kinds: Map<Kind, Tally>): Tally {
  const answered = [...kinds].filter(([kind]) => kind !== "no answer").map(([, tally]) => tally);
  const sum = (of: "questions" | "first" | "top" | "reciprocal") => answered.reduce((total, t) => total + t[of], 0);
  return { questions: sum("questions"), first: sum("first"), top: sum("top"), reciprocal: sum("reciprocal"), missed: answered.flatMap((t) => t.missed) };
}
