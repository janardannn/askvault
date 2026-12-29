/** Carries out one run: reads the waiting notes, then writes the report. */

import type { Engine } from "../engine/protocol";
import { markRefused } from "../catalog";
import { desk } from "../desk";
import { isPrivacyRefusal } from "../errors";
import { nextEdit } from "../records";
import { catchUp } from "../settings";
import { isLeftOut } from "../vault-browser";
import { FormRefused, problemWith, Unfinished, type Ask, type AskReply, type AskRequest } from "./ask";
import { finish, piecesOf, writeText, type Written } from "./compose";
import type { Piece } from "./condense";
import { reasonFor, vaultProblem } from "./folder";
import { takeOut, withNotes } from "./notes";
import { priceOf, roomFor, tokensOf, type Condensed } from "./plan";
import { findIn, hashOf, readWhole, type Partly } from "./read";
import { inTurns } from "./turns";
import type { Finding, NoteResult, PlannedNote, Report } from "./types";

export const LEEWAY = 1.25;
const FIRST_WAIT = 2000;
const LONGEST_WAIT = 60_000;
const MOST_WAITS = 8; // in a row, about four minutes
const TRIES = 3;
const FRESH = 15_000; // how old an answer to "what is left out?" may be

/** What the user said yes to. `cost` is null when the price isn't known. */
export interface Allowance {
  cost: number | null;
  tokens: number;
}

/** What a run remembers between sessions, beside the report itself. */
export interface Progress {
  /** Where the run stops itself, counted from its very start. Without a limit nothing is sent. */
  limit: Allowance | null;
  tokens: number; // sent and received so far
  leftOut: string[]; // notes the user took out of the plan
  modelRefused: boolean; // it stopped because of the model
  byWords: boolean; // notes added since the first run were searched for by their words only
  partly: Record<string, Partly>; // notes that were stopped halfway, by path
  /** `of` tells what they were made from, so they are used only for the same findings and model. */
  condensed: { of: string; texts: Condensed } | null;
  written: (Written & { of: string }) | null;
}

export const freshProgress = (): Progress => ({
  limit: null,
  tokens: 0,
  leftOut: [],
  modelRefused: false,
  byWords: false,
  partly: {},
  condensed: null,
  written: null,
});

const isWaiting = (note: NoteResult) => note.status === "waiting";
export const unread = (path: string): NoteResult => ({ path, hash: "", status: "waiting", findings: [] });

/** Tells whether the text was written from these findings. */
export const keyForText = (findings: Finding[]) => hashOf(JSON.stringify(findings));
export const keyForPieces = (pieces: Piece[], model: string) => hashOf(JSON.stringify([model, pieces.map((p) => p.text)]));

export interface Stop {
  /** "removed" is deleted here. "elsewhere" is deleted or gone on with in another browser. */
  state: "paused" | "over-budget" | "failed" | "removed" | "elsewhere";
  error?: string;
}

/** Thrown to leave a note as it was because the run is stopping. */
class Stopped extends Error {}

/** Thrown when what was about to be sent is from a folder the user has left out by now. */
class LeftOut extends Error {}

export interface RunDeps {
  engine: Engine;
  ask: Ask;
  wait: (ms: number) => Promise<void>;
  getLeftOut: () => string[];
  onChange: (report: Report) => void;
}

export class Run {
  stop: Stop | null = null;
  known = new Map<string, PlannedNote>();
  private stopping = new AbortController();
  private cutting = new AbortController();
  private cooling: Promise<void> | null = null;
  private waits = 0;
  /** Settles when the last change is saved. */
  saving: Promise<void> = Promise.resolve();
  /** The name when it was last saved, to tell when it got another one elsewhere. */
  private title: string;

  constructor(
    public report: Report,
    public progress: Progress,
    private deps: RunDeps,
  ) {
    this.title = report.title;
  }

  // ---- saving ----

  /** Counts here at once. Resolves when it is saved, and stops the run when it can't be: what isn't saved could have to be paid for again. */
  save(patch: Partial<Report> = {}): Promise<void> {
    this.report = { ...this.report, ...patch, updatedAt: nextEdit(this.report.updatedAt) };
    this.deps.onChange(this.report);
    if (this.isLost) return Promise.resolve();
    this.saving = this.write(this.report, this.progress).catch((err) => {
      this.halt({ state: "paused", error: `The reading stopped, because it couldn't be saved. ${(err as Error).message}` });
      throw err;
    });
    this.saving.catch(() => {}); // for those who don't wait for it
    return this.saving;
  }

  private async write(report: Report, progress: Progress): Promise<void> {
    const { id, by, title } = report;
    const was = this.title;
    this.title = title;
    const isMine = (now: Report | undefined) => !now?.by || now.by === by;
    const sure = { sure: true };
    const [isSaved] = await Promise.all([
      desk().change<Report>("report", id, (now, gone) => (gone || !isMine(now) ? null : { ...report, title: now && now.title !== was ? now.title : title }), sure),
      desk().change<Progress>("progress", id, (_, gone) => (gone ? null : progress), sure),
    ]);
    if (!isSaved) return this.drop("elsewhere");
    const saved = await desk().get<Report>("report", id);
    if (!saved || saved.title === this.title || this.report.title !== title) return;
    this.title = saved.title;
    this.report = { ...this.report, title: saved.title };
    this.deps.onChange(this.report);
  }

  // ---- stopping ----

  /** Requests already sent are left to finish, since they are paid for. */
  halt(stop: Stop) {
    this.stop ??= stop;
    this.stopping.abort();
  }

  /** The report is deleted or somebody else's, so nothing more is wanted. */
  drop(state: "removed" | "elsewhere" = "removed") {
    this.stop = { state };
    this.stopping.abort();
    this.cutting.abort();
  }

  get isLost() {
    return this.stop?.state === "removed" || this.stop?.state === "elsewhere";
  }

  restart() {
    this.stop = null;
    this.stopping = new AbortController();
    this.waits = 0;
  }

  /** Waits for something, but not once the run is stopping. */
  private orStop<T>(work: Promise<T>): Promise<T> {
    const { signal } = this.stopping;
    return new Promise((resolve, reject) => {
      const stop = () => reject(new Stopped());
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
  }

  // ---- money ----

  /** The user agreed to this much from here on. The run stops itself a quarter above it. */
  allow({ cost, tokens }: Allowance) {
    const { cost: spent } = this.report;
    this.progress = {
      ...this.progress,
      limit: { cost: cost === null ? null : spent + cost * LEEWAY, tokens: this.progress.tokens + tokens * LEEWAY },
    };
    this.report = { ...this.report, estimatedCost: cost === null ? null : spent + cost };
  }

  private spend(request: AskRequest, reply: AskReply) {
    const input = reply.input || tokensOf(request.system + request.prompt);
    const output = reply.output || tokensOf(reply.text);
    const price = reply.cost ?? priceOf(request.model, input, output);
    const cost = this.report.cost + (price ?? 0);
    const tokens = this.progress.tokens + input + output;
    const { limit } = this.progress;
    const over = !!limit && (limit.cost === null || price === null ? tokens > limit.tokens : cost > limit.cost);
    // the next request stops the run, so one that needs no more requests still gets finished
    this.progress = { ...this.progress, tokens, limit: over ? null : limit };
    // whatever came of the answer is saved next, and what it cost along with it
    this.report = { ...this.report, cost };
  }

  // ---- asking ----

  /** Asks about text from these notes. */
  private callFor = (paths: string[]) => async (request: Pick<AskRequest, "task" | "system" | "prompt" | "schema">): Promise<AskReply> => {
    const { model } = this.report;
    const full: AskRequest = { ...request, model, maxTokens: roomFor(model).answer, signal: this.cutting.signal };
    for (let tries = 1; ; ) {
      if (this.cooling) await this.cooling;
      await catchUp(FRESH); // a folder can also be left out on another device while this runs
      if (!this.progress.limit) this.halt({ state: "over-budget" });
      if (this.stop) throw new Stopped();
      const folders = this.deps.getLeftOut();
      if (paths.some((p) => isLeftOut(p, folders))) throw new LeftOut();
      try {
        // some providers answer a form they can't handle as if they were down
        const reply = await this.deps.ask(tries === TRIES ? { ...full, schema: undefined } : full);
        this.waits = 0;
        this.spend(full, reply);
        return reply;
      } catch (failure) {
        if (this.cutting.signal.aborted) throw new Stopped();
        // it was free and no fault of the note, but a folder may have been left out since, so check that again
        if (failure instanceof FormRefused) continue;
        const unfinished = failure instanceof Unfinished;
        const err = unfinished ? failure.cause : failure;
        const problem = problemWith(err, model);
        if (unfinished) {
          this.spend(full, failure.reply);
          if (request.task !== "read") {
            // these are the dearest requests, so only the user can have one sent again
            this.progress = { ...this.progress, limit: null };
            this.halt({ state: "paused", error: problem.message });
            throw new Stopped();
          }
          await this.save();
        }
        if (problem.kind === "note") throw new Error(problem.message);
        if (problem.kind === "flaky") {
          if (++tries > TRIES) throw new Error(problem.message);
          await this.orStop(this.deps.wait(FIRST_WAIT * tries));
          continue;
        }
        const tooLong = (problem.wait ?? 0) > 2 * LONGEST_WAIT;
        if (problem.kind === "halt" || tooLong || (!this.cooling && this.waits >= MOST_WAITS)) {
          this.progress = { ...this.progress, modelRefused: problem.model };
          if (isPrivacyRefusal(err)) void markRefused(model); // so "Best free" offers another one
          this.halt({ state: "paused", error: problem.message });
          throw new Stopped();
        }
        // requests that were refused together wait together
        this.cooling ??= this.coolDown(problem.wait);
      }
    }
  };

  private async coolDown(asked = 0): Promise<void> {
    const ms = Math.max(asked, Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** this.waits++));
    try {
      await this.orStop(this.deps.wait(ms));
    } catch {
      /* stopping; the caller sees that next */
    } finally {
      this.cooling = null;
    }
  }

  // ---- the work ----

  /** Null when the note stays as it was, because the run is stopping or the note is left out. */
  private async readNote({ path }: NoteResult): Promise<NoteResult | null> {
    if (isLeftOut(path, this.deps.getLeftOut())) return null;
    const failed = (err: unknown): NoteResult => ({ path, hash: "", status: "failed", error: reasonFor(err), findings: [] });
    let text: string;
    try {
      text = await this.orStop(readWhole(this.deps.engine, path));
    } catch (err) {
      return err instanceof Stopped || (await this.vaultLost(err)) ? null : failed(err);
    }
    try {
      const hash = await hashOf(text);
      const { findings, dropped } = await findIn({
        text,
        hash,
        path,
        date: this.known.get(path)?.date ?? "",
        question: this.report.question,
        model: this.report.model,
        before: this.progress.partly[path],
        keep: (partly) => {
          this.progress = { ...this.progress, partly: { ...this.progress.partly, [path]: partly } };
          return this.save();
        },
        call: this.callFor([path]),
      });
      return { path, hash, status: "read", findings, dropped };
    } catch (err) {
      return err instanceof Stopped || err instanceof LeftOut ? null : failed(err);
    }
  }

  /** When every note would fail, the run waits instead. */
  private async vaultLost(err: unknown): Promise<boolean> {
    const problem = await vaultProblem(this.deps.engine, err);
    if (problem) this.halt({ state: "paused", error: problem });
    return !!problem;
  }

  private readNotes(): Promise<void> {
    return inTurns(this.report.notes.filter(isWaiting), async (note) => {
      const done = this.stop ? null : await this.readNote(note);
      if (!done) return;
      const { [note.path]: _, ...partly } = this.progress.partly;
      this.progress = { ...this.progress, partly };
      const notes = this.report.notes.map((n) => (n.path === done.path ? done : n));
      await this.save(withNotes(this.report, notes)).catch(() => {}); // it stops by itself then
    });
  }

  private async writeReport(): Promise<void> {
    const { notes, question, model } = this.report;
    if (!notes.some((n) => n.status === "read"))
      return void (await this.save({
        state: "failed",
        error: `None of these notes could be read. ${notes[0]?.error ?? ""}`.trim(),
      }));
    const findings = notes.flatMap((n) => n.findings);
    const of = await keyForText(findings);
    let { written } = this.progress;
    if (written?.of !== of) {
      const from = await keyForPieces(piecesOf(findings, this.known), model);
      if (this.progress.condensed?.of !== from) this.progress = { ...this.progress, condensed: { of: from, texts: {} } };
      const { texts } = this.progress.condensed!;
      const keep = (place: string, text: string) => {
        texts[place] = text;
        return this.save();
      };
      const call = this.callFor(notes.map((n) => n.path));
      written = { of, ...(await writeText({ question, findings, notes: this.known, model, condensed: texts, keep, call })) };
    }
    this.progress = { ...this.progress, written, condensed: null };
    const markdown = finish(written, this.report, this.progress.byWords);
    const { markdown: before, written: at, createdAt, updatedAt } = this.report;
    const now = Date.now();
    const last = markdown === before ? (at?.last ?? updatedAt) : now;
    await this.save({ state: "done", markdown, written: { first: at?.first ?? (before ? createdAt : now), last } });
  }

  /** False when a folder is left out or taken back meanwhile, so that there is more to do. */
  private async finished(): Promise<boolean> {
    ({ report: this.report, progress: this.progress } = takeOut(this.report, this.progress, this.deps.getLeftOut()));
    if (this.report.notes.some(isWaiting)) return false;
    try {
      await this.writeReport();
      return true;
    } catch (err) {
      if (err instanceof LeftOut) return false;
      throw err;
    }
  }

  /** Resolves with the reason if the run stopped before it was finished. */
  async work(): Promise<Stop | null> {
    try {
      await this.save({ state: "running", error: undefined });
      do {
        await this.readNotes();
        if (this.stop) return this.stop;
      } while (!(await this.finished()));
      return null;
    } catch (err) {
      if (!(err instanceof Stopped) && !(await this.vaultLost(err)))
        this.halt({ state: "failed", error: reasonFor(err) });
      return this.stop;
    }
  }
}
