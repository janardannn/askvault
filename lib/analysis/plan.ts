/** Chooses the notes for a run and works out what reading them would cost. */

import { AUTO_FREE, ensureCatalog, findModel } from "../catalog";
import type { Engine, Filters, SectionHit } from "../engine/protocol";
import { explainError } from "../errors";
import type { PlannedNote, RunPlan, Scope } from "./types";

const FALLBACK_CONTEXT = 32_000;
// even models with a huge window miss things in very long texts
const LONGEST_PART = 24_000;
const PROMPT_TOKENS = 450;
const REPORT_TOKENS = 1500;

/** Four bytes a token holds up across languages, unlike four characters. */
export function tokensOf(text: string): number {
  return Math.ceil(new TextEncoder().encode(text).length / 4);
}

/** How much text fits in one request, and how long an answer may be. */
export function roomFor(model: string): { text: number; answer: number } {
  const context = findModel(model)?.context ?? FALLBACK_CONTEXT;
  return {
    text: Math.max(1000, Math.floor(context * 0.5) - PROMPT_TOKENS),
    answer: Math.min(8000, Math.floor(context * 0.25)),
  };
}

export const partSize = (model: string) => Math.min(LONGEST_PART, roomFor(model).text);

/** US dollars, or null when the price isn't known. */
export function priceOf(model: string, input: number, output: number): number | null {
  const price = findModel(model);
  return price ? (input * price.inCost + output * price.outCost) / 1e6 : null;
}

/** Everything a run would send and receive: reading each note, then writing the report. */
export function estimate(notes: { tokens: number }[], model: string): { tokens: number; cost: number | null } {
  if (notes.length === 0) return { tokens: 0, cost: priceOf(model, 0, 0) };
  const size = partSize(model);
  let input = 0;
  let found = 0;
  for (const { tokens } of notes) {
    input += tokens + PROMPT_TOKENS * Math.max(1, Math.ceil(tokens / size));
    found += Math.min(2000, 200 + tokens * 0.25);
  }
  const { text } = roomFor(model);
  const stages = found > text ? 2 : 1;
  input += found * stages + PROMPT_TOKENS;
  const output = found + REPORT_TOKENS + (stages > 1 ? found / 2 : 0);
  return { tokens: Math.ceil(input + output), cost: priceOf(model, input, output) };
}

/** Every note matching the filters, however many pages that takes. */
export async function listAll(engine: Engine, filters: Filters = {}): Promise<PlannedNote[]> {
  const found = new Map<string, PlannedNote>();
  for (let offset = 0; ; ) {
    const page = await engine.listNotes({ ...filters, sort: "path", limit: 100, offset });
    for (const n of page.notes)
      found.set(n.path, { path: n.path, title: n.title, date: n.date, tokens: Math.max(1, Math.ceil((n.sizeKB * 1024) / 4)) });
    offset += page.notes.length;
    if (page.notes.length === 0 || offset >= page.total) return [...found.values()];
  }
}

const unlisted = (path: string): PlannedNote => ({
  path,
  title: (path.split("/").pop() ?? path).replace(/\.md$/i, ""),
  date: "",
  tokens: 0,
});

/** `unlisted` are chosen notes the index doesn't hold. They are tried, so they can be reported. */
export async function findNotes(
  engine: Engine,
  question: string,
  scope: Scope,
): Promise<{ notes: PlannedNote[]; unlisted: PlannedNote[] }> {
  if (scope.kind === "notes") {
    const known = new Map((await listAll(engine)).map((n) => [n.path, n]));
    const paths = [...new Set(scope.paths)];
    return {
      notes: paths.flatMap((p) => known.get(p) ?? []),
      unlisted: paths.filter((p) => !known.has(p)).map(unlisted),
    };
  }
  const filters = scope.filters ?? {};
  const listed = await listAll(engine, filters);
  if (scope.kind === "relevant") {
    const known = new Map(listed.map((n) => [n.path, n]));
    return { notes: (await relevantPaths(engine, question, filters)).flatMap((p) => known.get(p) ?? []), unlisted: [] };
  }
  // whether an unreadable note has a tag or date can't be known, but its folder can
  const failed = filters.tags?.length || filters.after || filters.before ? [] : (await engine.status()).failed;
  const missed = failed.filter(
    (p) => (!filters.folder || p.startsWith(`${filters.folder}/`)) && !listed.some((n) => n.path === p),
  );
  return {
    notes: listed.sort((a, b) => b.date.localeCompare(a.date) || a.path.localeCompare(b.path)),
    unlisted: missed.map(unlisted),
  };
}

export async function planRun(engine: Engine, question: string, scope: Scope, model: string): Promise<RunPlan> {
  await ensureCatalog();
  if (model === AUTO_FREE) throw new Error(explainError(null, model));
  // a folder that can't be checked still has its last index, and reading reports what is missing
  await engine.sync().catch(() => {});
  const found = await findNotes(engine, question, scope);
  const notes = [...found.notes, ...found.unlisted];
  return {
    question,
    scope,
    notes,
    model,
    tokens: notes.reduce((sum, n) => sum + n.tokens, 0),
    estimatedCost: estimate(notes, model).cost,
  };
}

// ---- finding every relevant note ---------------------------------------------

// words about the asking rather than the subject
const FILLER = new Set(
  `a about across after again all also am an and any anything are as at be because been before being between both but by can change changed
  changes compare could did do does doing each ever every everything explain find for from get give had has have how i if in into is it its just
  know list made make many me mention mentioned more most much my myself no not note notes of off on one only or other our out over said say
  should show since so some something summarise summarize summary tell than that the their them then there these they thing things think
  thinking this those thought thoughts through to under until up us use using vault very was we were what when where which while who why
  will with would write written wrote you your`.split(/\s+/),
);
const EDGES = /^["'“”‘’([{<]+|["'“”‘’)\]}>,.;:!?]+$/g;
const MOST_TOPICS = 4;

/** The words that carry the subject, and the phrases they form: "remote work" and "office leases". */
function subjectOf(question: string): { subject: string; topics: string[] } {
  const topics: string[][] = [[]];
  for (const raw of question.split(/\s+/)) {
    const word = raw.replace(EDGES, "");
    if (!word || FILLER.has(word.toLowerCase())) topics.push([]);
    else topics.at(-1)!.push(word);
    if (/[,;:.!?]$/.test(raw)) topics.push([]);
  }
  const phrases = topics.filter((t) => t.length).map((t) => t.join(" "));
  return { subject: phrases.join(" ") || question, topics: phrases.slice(0, MOST_TOPICS) };
}

/** Best matches first, but every match: the user decides what to drop, not a cut-off. */
async function relevantPaths(engine: Engine, question: string, filters: Filters): Promise<string[]> {
  const { subject, topics } = subjectOf(question);
  const limit = Math.max(500, (await engine.status()).sections);
  const found = new Set<string>();
  const keep = (hits: SectionHit[]) => hits.forEach((h) => found.add(h.path));
  keep(await engine.search(subject, { filters, limit }));
  // the full question only adds what is close in meaning; its other words match anything
  if (subject !== question)
    keep((await engine.search(question, { filters, limit })).filter((h) => h.via.includes("meaning")));
  for (const topic of topics) if (topic !== subject) keep(await engine.search(topic, { filters, limit, mode: "keyword" }));
  return [...found];
}
