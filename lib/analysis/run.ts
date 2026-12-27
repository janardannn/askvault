/** Carries out one run: reads the waiting notes, then writes the report. */

import type { Engine } from "../engine/protocol";
import { nextEdit, writeState } from "../db";
import { putReport } from "../reports";
import { problemWith, type Ask, type AskReply, type AskRequest } from "./ask";
import { composeReport } from "./compose";
import { estimate, priceOf, roomFor, tokensOf } from "./plan";
import { findIn, hashOf, readWhole } from "./read";
import type { NoteResult, PlannedNote, Report } from "./types";

const AT_ONCE = 4;
const LEEWAY = 1.25;
const FIRST_WAIT = 2000;
const LONGEST_WAIT = 60_000;
const MOST_WAITS = 8; // in a row, about four minutes
const TRIES = 3;

/** What a run remembers between sessions, beside the report itself. */
export interface Progress {
  /**
   * Where the run stops itself. `cost` is null when the price isn't known. With
   * no limit at all, a new one is set from the work left before continuing.
   */
  limit: { cost: number | null; tokens: number } | null;
  tokens: number; // sent and received so far
  leftOut: string[]; // notes the user took out of the plan
  stale: boolean; // notes were read since the report was last written
  modelRefused: boolean; // it stopped because of the model, so another may be used
  recheck: boolean; // a rerun hasn't finished looking for changed notes yet
}

export const progressKey = (id: string) => `run:${id}`;

export interface Stop {
  state: "paused" | "over-budget" | "failed" | "removed";
  error?: string;
}

/** Thrown to leave a note as it was because the run is stopping. */
class Stopped extends Error {}

export interface RunDeps {
  engine: Engine;
  ask: Ask;
  wait: (ms: number) => Promise<void>;
  onChange: (report: Report) => void;
}

export class Run {
  stop: Stop | null = null;
  known = new Map<string, PlannedNote>();
  private stopping = new AbortController();
  private cutting = new AbortController();
  private cooling: Promise<void> | null = null;
  private waits = 0;
  /** Settles when everything up to now is saved. */
  saving: Promise<void> = Promise.resolve();
  private written: Report | null = null;

  constructor(
    public report: Report,
    public progress: Progress,
    private deps: RunDeps,
  ) {}

  // ---- saving ----

  save(patch: Partial<Report> = {}): Promise<void> {
    this.report = { ...this.report, ...patch, updatedAt: nextEdit(this.report.updatedAt) };
    this.deps.onChange(this.report);
    // one write at a time, so an older version can never land on top of a newer one
    this.saving = this.saving
      .catch(() => {})
      .then(async () => {
        if (this.written === this.report || this.stop?.state === "removed") return;
        const latest = this.report;
        await writeState(progressKey(latest.id), this.progress);
        await putReport(latest);
        this.written = latest;
      });
    return this.saving;
  }

  // ---- stopping ----

  /** Requests already sent are left to finish, since they are paid for. */
  halt(stop: Stop) {
    this.stop ??= stop;
    this.stopping.abort();
  }

  /** The report is being deleted, so nothing more is wanted. */
  drop() {
    this.stop = { state: "removed" };
    this.stopping.abort();
    this.cutting.abort();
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

  /** Allows a quarter more than the work left should cost, or than the user agreed to if that is less. */
  setLimit(notes: { tokens: number }[], agreed: number | null = null) {
    const { cost: spent, model } = this.report;
    const work = estimate(notes, model);
    const prices = [work.cost, agreed].filter((c) => c !== null);
    const cost = prices.length ? Math.min(...prices) : null;
    this.progress = {
      ...this.progress,
      limit: { cost: cost === null ? null : spent + cost * LEEWAY, tokens: this.progress.tokens + work.tokens * LEEWAY },
    };
    this.report = { ...this.report, estimatedCost: cost === null ? null : spent + cost };
  }

  private spend(request: AskRequest, reply: AskReply) {
    const input = reply.input || tokensOf(request.system + request.prompt);
    const output = reply.output || tokensOf(reply.text);
    const cost = this.report.cost + (reply.cost ?? priceOf(request.model, input, output) ?? 0);
    const tokens = this.progress.tokens + input + output;
    const { limit } = this.progress;
    const over = !!limit && (limit.cost === null ? tokens > limit.tokens : cost > limit.cost);
    this.report = { ...this.report, cost };
    this.progress = { ...this.progress, tokens, limit: over ? null : limit };
    if (over) this.halt({ state: "over-budget" });
  }

  // ---- asking ----

  private call = async (request: Pick<AskRequest, "task" | "system" | "prompt">): Promise<AskReply> => {
    const { model } = this.report;
    const full: AskRequest = { ...request, model, maxTokens: roomFor(model).answer, signal: this.cutting.signal };
    for (let tries = 1; ; ) {
      if (this.cooling) await this.cooling;
      if (this.stop) throw new Stopped();
      try {
        const reply = await this.deps.ask(full);
        this.waits = 0;
        this.spend(full, reply);
        return reply;
      } catch (err) {
        if (this.cutting.signal.aborted) throw new Stopped();
        const problem = problemWith(err, model);
        if (problem.kind === "note") throw new Error(problem.message);
        if (problem.kind === "flaky") {
          if (++tries > TRIES) throw new Error(problem.message);
          await this.orStop(this.deps.wait(FIRST_WAIT * tries));
          continue;
        }
        const tooLong = (problem.wait ?? 0) > 2 * LONGEST_WAIT;
        if (problem.kind === "halt" || tooLong || (!this.cooling && this.waits >= MOST_WAITS)) {
          this.progress = { ...this.progress, modelRefused: problem.model };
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

  /** Null when the run is stopping and the note is still to be read. */
  private async readNote({ path }: NoteResult): Promise<{ result: NoteResult; dropped: number } | null> {
    const failed = (err: unknown) => ({
      result: { path, hash: "", status: "failed" as const, error: reasonFor(err), findings: [] },
      dropped: 0,
    });
    let text: string;
    try {
      text = await this.orStop(readWhole(this.deps.engine, path));
    } catch (err) {
      return err instanceof Stopped || (await this.vaultLost(err)) ? null : failed(err);
    }
    try {
      const { findings, dropped } = await findIn({
        text,
        path,
        date: this.known.get(path)?.date ?? "",
        question: this.report.question,
        model: this.report.model,
        call: this.call,
      });
      return { result: { path, hash: await hashOf(text), status: "read", findings }, dropped };
    } catch (err) {
      return err instanceof Stopped ? null : failed(err);
    }
  }

  /**
   * Tells a problem with one note from a problem with the folder or the engine.
   * Then every note would fail, so the run waits instead.
   */
  async vaultLost(err: unknown): Promise<boolean> {
    const since = Date.now();
    const status = await this.deps.engine.sync().catch(() => null);
    // an error can also be about search by meaning, while the folder is fine
    const unchecked = status?.state === "error" && (status.updatedAt ?? 0) < since;
    if (status && status.state !== "blocked" && !unchecked) return false;
    this.halt({ state: "paused", error: status?.message ?? reasonFor(err) });
    return true;
  }

  private async readNotes(): Promise<void> {
    const waiting = this.report.notes.filter((n) => n.status === "waiting");
    const worker = async () => {
      for (let note = waiting.shift(); note && !this.stop; note = waiting.shift()) {
        const done = await this.readNote(note);
        if (!done) return;
        this.progress = { ...this.progress, stale: true };
        await this.save({
          notes: this.report.notes.map((n) => (n.path === done.result.path ? done.result : n)),
          droppedQuotes: this.report.droppedQuotes + done.dropped,
        }).catch((err) => this.halt({ state: "failed", error: reasonFor(err) }));
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  }

  private async writeReport(): Promise<void> {
    const { notes, question, droppedQuotes, model } = this.report;
    if (!this.progress.stale && this.report.markdown) return void (await this.save({ state: "done" }));
    if (!notes.some((n) => n.status === "read"))
      return void (await this.save({
        state: "failed",
        error: `None of these notes could be read. ${notes[0]?.error ?? ""}`.trim(),
      }));
    const dates = new Map([...this.known.values()].map((n) => [n.path, n.date]));
    const markdown = await composeReport({ question, notes, droppedQuotes, dates, model, call: this.call });
    this.progress = { ...this.progress, stale: false };
    await this.save({ state: "done", markdown });
  }

  /**
   * `prepare` changes what there is to do before the reading starts. Resolves
   * with the reason if the run stopped before it was finished.
   */
  async work(prepare: (run: Run) => Promise<void>): Promise<Stop | null> {
    try {
      await this.save({ state: "running", error: undefined });
      await prepare(this);
      await this.readNotes();
      if (this.stop) return this.stop;
      await this.writeReport();
      return null;
    } catch (err) {
      if (!(err instanceof Stopped) && !(await this.vaultLost(err)))
        this.halt({ state: "failed", error: reasonFor(err) });
      return this.stop;
    }
  }
}

function reasonFor(err: unknown): string {
  const { name, message } = (err ?? {}) as Error;
  if (name === "QuotaExceededError") return "This browser is out of storage space.";
  return message || "Something went wrong. Try again.";
}
