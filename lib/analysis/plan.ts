/** Chooses the notes for a run and works out what reading them would cost. */

import { AUTO_FREE, ensureCatalog, findModel } from "../catalog";
import { fold, folderOf } from "../engine/filters";
import type { Engine, Filters, SectionHit } from "../engine/protocol";
import { explainError } from "../errors";
import { condense, sizeOf, type Piece } from "./condense";
import type { PlannedNote, RunPlan, Scope } from "./types";

const FALLBACK_CONTEXT = 32_000;
// even models with a huge window miss things in very long texts
const LONGEST_PART = 24_000;
const PROMPT_TOKENS = 450;
const REPORT_TOKENS = 1500;
const CONDENSED_TO = 0.6;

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

export const pieceOf = (numbers: number[], text: string): Piece => ({ numbers, text, tokens: tokensOf(text) });

/** What fits beside the question when findings are condensed or written up. */
export const roomForFindings = (model: string, question: string) => roomFor(model).text - tokensOf(question);

/** Condensed findings by round and place in it, so what is paid for is never asked for again. */
export type Condensed = Record<string, string>;
export const placeOf = (round: number, nth: number) => `${round}.${nth}`;

/**
 * Everything still to send and receive: reading these notes, then condensing and
 * writing up what they give together with the findings `held` already.
 */
export function estimate(
  notes: { tokens: number }[],
  model: string,
  question = "",
  held: Piece[] = [],
  condensed: Condensed = {},
): { tokens: number; cost: number | null } {
  const size = partSize(model);
  const overhead = PROMPT_TOKENS + tokensOf(question);
  let input = 0;
  let output = 0;
  const ask = (tokens: number, answer: number, times = 1) => {
    input += tokens + overhead * times;
    output += answer;
  };
  const expected = notes.map(({ tokens }): Piece => {
    const parts = Math.max(1, Math.ceil(tokens / size));
    const found = parts * Math.min(2000, 200 + (tokens / parts) * 0.25);
    ask(tokens, found, parts);
    return { numbers: [], text: "", tokens: found };
  });

  const pieces = [...held, ...expected];
  if (pieces.length) {
    const { answer } = roomFor(model);
    const rounds = condense(pieces, roomForFindings(model, question));
    let step = rounds.next();
    for (let round = 0; !step.done; round++) {
      const shorter = step.value.map((group, i): Piece => {
        const text = condensed[placeOf(round, i)];
        if (text !== undefined) return pieceOf([], text);
        const kept = Math.min(answer, sizeOf(group) * CONDENSED_TO);
        ask(sizeOf(group), kept);
        return { numbers: [], text: "", tokens: kept };
      });
      step = rounds.next(shorter);
    }
    const material = sizeOf(step.value.pieces);
    if (step.value.fits) ask(material, Math.min(answer, REPORT_TOKENS + material * 0.1));
  }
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

export interface Found {
  notes: PlannedNote[];
  unlisted: PlannedNote[]; // the index doesn't hold these, but they are tried, so they can be reported
  unsure: string[]; // couldn't be opened, so nobody knows whether they match
}

/**
 * `before` holds the notes a report covers already, for running it again. Then
 * nothing may be sent, so new notes are searched for by their words only.
 */
export async function findNotes(engine: Engine, question: string, scope: Scope, before?: ReadonlySet<string>): Promise<Found> {
  const { failed } = await engine.status();
  if (scope.kind === "notes") {
    const known = new Map((await listAll(engine)).map((n) => [n.path, n]));
    const paths = [...new Set(scope.paths)];
    // when a report is run again, a note that is gone was deleted, unless it only couldn't be opened
    const missing = paths.filter((p) => !known.has(p) && (!before || failed.includes(p)));
    return { notes: paths.flatMap((p) => known.get(p) ?? []), unlisted: missing.map(unlisted), unsure: [] };
  }

  const filters = scope.filters ?? {};
  let notes = await listAll(engine, filters);
  if (scope.kind === "relevant") {
    const known = new Map(notes.map((n) => [n.path, n]));
    const paths = await relevantPaths(engine, question, filters, !before);
    notes = [...new Set([...(before ?? []), ...paths])].flatMap((p) => known.get(p) ?? []);
  } else notes.sort((a, b) => b.date.localeCompare(a.date) || a.path.localeCompare(b.path));

  // the folder of a note that can't be opened is known, but not its tags, its date or what it is about
  const folder = fold(folderOf(filters));
  const chosen = new Set(notes.map((n) => n.path));
  const unopened = failed.filter((p) => !chosen.has(p) && (!folder || fold(p).startsWith(`${folder}/`)));
  const certain = scope.kind === "filters" && !filters.tags?.length && !filters.after && !filters.before;
  const belongs = (path: string) => certain || !!before?.has(path);
  return { notes, unlisted: unopened.filter(belongs).map(unlisted), unsure: unopened.filter((p) => !belongs(p)) };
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
    unsure: found.unsure,
    model,
    tokens: notes.reduce((sum, n) => sum + n.tokens, 0),
    estimatedCost: estimate(notes, model, question).cost,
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
async function relevantPaths(engine: Engine, question: string, filters: Filters, byMeaning: boolean): Promise<string[]> {
  const { subject, topics } = subjectOf(question);
  const limit = Math.max(500, (await engine.status()).sections);
  const found = new Set<string>();
  const keep = (hits: SectionHit[]) => hits.forEach((h) => found.add(h.path));
  keep(await engine.search(subject, { filters, limit, mode: byMeaning ? "auto" : "keyword" }));
  // the full question only adds what is close in meaning; its other words match anything
  if (byMeaning && subject !== question)
    keep((await engine.search(question, { filters, limit })).filter((h) => h.via.includes("meaning")));
  for (const topic of topics) if (topic !== subject) keep(await engine.search(topic, { filters, limit, mode: "keyword" }));
  return [...found];
}
