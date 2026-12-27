/** Works out what continuing, retrying or running a report again would take, before anyone agrees to it. */

import { AUTO_FREE, ensureCatalog, findModel, getCatalogState, labelFor, resolveModel } from "../catalog";
import { LOST_ACCESS } from "../engine/errors";
import type { Engine } from "../engine/protocol";
import { explainError } from "../errors";
import { isLeftOut } from "../vault-browser";
import { piecesOf } from "./compose";
import { checkFolder, reasonFor, vaultProblem } from "./folder";
import { takeOut, withNotes } from "./notes";
import { estimate, findNotes, listAll, partSize } from "./plan";
import { hashOf, readWhole } from "./read";
import { keyForPieces, keyForText, LEEWAY, unread, type Allowance, type Progress } from "./run";
import { inTurns } from "./turns";
import type { NextRun, NextStep, NoteResult, PlannedNote, Report } from "./types";

interface Deps {
  engine: Engine;
  getModel: () => string;
  getLeftOut: () => string[];
}

/** What a run sets out with. */
export interface Start {
  report: Report;
  progress: Progress;
  known: Map<string, PlannedNote>;
}

interface Outlook extends Start {
  next: NextRun;
  idle: boolean; // the report is up to date already
}

/**
 * Works out on this device alone what a step would take. Changes nothing. Only
 * once the user `agreed` does the engine check the folder first, because it also
 * sends out changed notes when search by meaning is on.
 */
export async function lookAhead(deps: Deps, before: Report, saved: Progress, step: NextStep, agreed?: string): Promise<Outlook> {
  const { engine } = deps;
  await ensureCatalog();
  const unchecked = agreed && step !== "resume" ? await checkFolder(engine) : before.unchecked;
  const known = new Map((await listAll(engine)).map((n) => [n.path, n]));
  const folders = deps.getLeftOut();
  let planned = await reportFor(step, before, saved, { engine, known, folders, problemWith: agreed ? vaultProblem : problemSoFar });
  // once the text itself isn't here any more, saying this would mean paying for a new one
  if (step === "rerun" && unchecked !== before.unchecked && (planned !== before || saved.written)) planned = { ...planned, unchecked };
  const idle = before.state === "done" && planned === before;
  // a finished report that isn't run again stays as it is
  const { report, progress } = idle ? { report: before, progress: saved } : takeOut(planned, saved, folders);
  const { question, notes } = report;
  const waiting = notes.filter((n) => n.status === "waiting");
  const partly = waiting.flatMap((n) => progress.partly[n.path] ?? []);
  const findings = notes.flatMap((n) => n.findings);
  const written = progress.written?.of === (await keyForText(findings));

  const send = !idle && (waiting.length > 0 || (findings.length > 0 && !written));
  const model = send ? (agreed ?? modelFor(report, progress, deps.getModel())) : report.model;
  const held = piecesOf([...findings, ...partly.flatMap((p) => p.findings)], known);
  const condensed = progress.condensed?.of === (await keyForPieces(held, model)) && !waiting.length ? progress.condensed.texts : {};
  const toRead = waiting.map(({ path }) => {
    const done = progress.partly[path];
    const read = done?.size === partSize(model) ? done.parts * done.size : 0;
    return { tokens: Math.max(0, (known.get(path)?.tokens ?? 0) - read) };
  });
  const work = send ? estimate(toRead, model, question, held, condensed) : { tokens: 0, cost: 0 };

  const modelChanged = model !== report.model;
  const { limit } = progress;
  // whether what is left fits in what the user agreed to before
  const covered =
    !!limit &&
    (limit.cost === null || work.cost === null
      ? progress.tokens + work.tokens <= limit.tokens
      : report.cost + work.cost <= limit.cost);
  const needsYes = send && (modelChanged || (step === "resume" ? !covered : waiting.length > 0 || work.cost !== 0));
  return {
    next: { step, notes: waiting.length, model, modelChanged, tokens: work.tokens, estimatedCost: work.cost, needsYes },
    report,
    progress: step === "rerun" ? { ...progress, byWords: await searchesByWords(engine, report, progress) } : progress,
    known,
    idle,
  };
}

/** How things are now, for comparing a report with. */
interface Now {
  engine: Engine;
  known: Start["known"];
  folders: string[]; // left out by the user
  problemWith: typeof vaultProblem;
}

/** The report as the step would start on it, or the same one when nothing changes. */
async function reportFor(step: NextStep, report: Report, progress: Progress, now: Now): Promise<Report> {
  if (step === "rerun") return withChangedNotes(report, progress, now);
  const failed = report.notes.filter((n) => n.status === "failed");
  // when not a single note could be read, trying again means reading them
  const again = step === "retry" || (report.state === "failed" && failed.length === report.notes.length);
  if (!again || !failed.length) return report;
  return { ...report, notes: report.notes.map((n) => (n.status === "failed" ? unread(n.path) : n)) };
}

async function withChangedNotes(report: Report, { leftOut }: Progress, { engine, known, folders, problemWith }: Now): Promise<Report> {
  const isWanted = (path: string) => !leftOut.includes(path) && !isLeftOut(path, folders);
  const before = new Map(report.notes.map((n) => [n.path, n]));
  const found = await findNotes(engine, report.question, report.scope, new Set(before.keys()));
  const wanted = [...found.notes, ...found.unlisted].filter((n) => isWanted(n.path));
  // in the order the report had, since a new order alone is no reason to write it again
  const place = new Map(report.notes.map((n, i) => [n.path, i]));
  wanted.sort((a, b) => (place.get(a.path) ?? place.size) - (place.get(b.path) ?? place.size));
  if (wanted.length === 0) throw new Error("No notes match this report any more. The last version is kept.");
  const notes: NoteResult[] = [];
  await inTurns(wanted, async ({ path }, i) => {
    const last = before.get(path);
    const same = last?.status === "read" && known.has(path) && (await stillSays(engine, path, last.hash, problemWith));
    notes[i] = same ? last : unread(path);
  });
  const unsure = found.unsure.filter(isWanted);
  const changed =
    notes.length !== before.size ||
    notes.some((n) => n.status === "waiting") ||
    unsure.join("\n") !== (report.unsure ?? []).join("\n");
  const gone = report.notes.filter((n) => isLeftOut(n.path, folders)).length;
  return changed ? { ...withNotes(report, notes), unsure, leftOut: gone || undefined } : report;
}

/** A note that can't be read counts as changed, so that reading it reports why. */
async function stillSays(engine: Engine, path: string, hash: string, problemWith: typeof vaultProblem): Promise<boolean> {
  try {
    return (await hashOf(await readWhole(engine, path))) === hash;
  } catch (err) {
    // without the folder nothing is known to have changed
    const problem = await problemWith(engine, err);
    if (problem) throw new Error(problem);
    return false;
  }
}

/** What is known to be wrong with the folder, without having the engine check it. */
async function problemSoFar(engine: Engine, err: unknown): Promise<string | null> {
  const { state, problem, message } = await engine.status();
  if (state === "blocked" || problem === "folder") return message ?? reasonFor(err);
  return reasonFor(err) === LOST_ACCESS ? LOST_ACCESS : null;
}

/** Looking for notes by meaning sends the question, which running a report again doesn't do. */
async function searchesByWords(engine: Engine, { scope }: Report, { byWords }: Progress): Promise<boolean> {
  return byWords || (scope.kind === "relevant" && (await engine.status()).embedded > 0);
}

/** The model agreed to before, or the one chosen now if that can't be used. */
function modelFor(report: Report, progress: Progress, chosen: string): string {
  if (!progress.modelRefused && !isGone(report.model, report.estimatedCost)) return report.model;
  const model = resolveModel(chosen);
  if (model === AUTO_FREE) throw new Error(explainError(null, model));
  return model;
}

/** It had a price, so it was on the list, and now it isn't. */
const isGone = (model: string, price: number | null) =>
  price !== null && getCatalogState().models.length > 0 && !findModel(model);

/** Throws when a step has come to mean more than the user said yes to. */
export function checkAgreed(next: NextRun, agreed: NextRun): void {
  if (next.tokens === 0) return;
  if (isGone(agreed.model, agreed.estimatedCost))
    throw new Error(`${labelFor(agreed.model)} isn't available any more. Try again to see which model can take over.`);
  const more =
    next.notes > agreed.notes ||
    next.tokens > agreed.tokens * LEEWAY ||
    (agreed.estimatedCost !== null && (next.estimatedCost ?? 0) > agreed.estimatedCost * LEEWAY);
  if (more) throw new Error("There is more to do now than you agreed to. Try again to see the new numbers.");
  if (next.needsYes && !agreed.needsYes) throw new Error("This report has changed in the meantime. Try again to see what is left.");
}

/** Only a new yes changes the limit of a run that goes on. Null keeps the one it has. */
export const allowedBy = ({ step, needsYes, estimatedCost: cost, tokens }: NextRun): Allowance | null =>
  step === "resume" && !needsYes ? null : { cost, tokens };
