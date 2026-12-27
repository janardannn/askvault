/** Thorough mode: keeps track of the runs, and of which tab each one belongs to. */

import { AUTO_FREE, ensureCatalog, findModel, getCatalogState, resolveModel } from "../catalog";
import { HANDLES_STORE, nextEdit, readState, transact, writeState } from "../db";
import type { Engine } from "../engine/protocol";
import { deleteReport, getReport, listReports, updateReport } from "../reports";
import { openRouterAsk, type Ask } from "./ask";
import { exportMarkdown } from "./export";
import { isLocked, lockReport } from "./lock";
import { findNotes, listAll, planRun } from "./plan";
import { hashOf, readWhole } from "./read";
import { progressKey, Run, type Progress } from "./run";
import type { Analysis, NoteResult, Report, RunPlan } from "./types";

const ELSEWHERE = "This report is being worked on in another tab.";
const TITLE_LENGTH = 60;

type Prepare = (run: Run) => Promise<void>;

interface Live {
  run: Run;
  next: Prepare | null; // what to do once requests from before a pause are in
  done: Promise<void>;
}

export function createAnalysis(
  deps: {
    engine: Engine;
    vaultId: string;
    vaultLabel: string;
    getApiKey: () => string;
    getModel: () => string;
    allowTraining: () => boolean;
  },
  {
    ask = openRouterAsk(deps),
    wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  }: { ask?: Ask; wait?: (ms: number) => Promise<void> } = {},
): Analysis {
  const { engine } = deps;
  const live = new Map<string, Live>();
  const opening = new Set<string>();
  const listeners = new Set<(report: Report) => void>();
  // what each plan listed, to tell which notes the user took out before starting
  const listed = new Map<string, string[]>();

  const emit = (report: Report) => listeners.forEach((l) => l(report));
  const planKey = ({ question, scope }: Pick<RunPlan, "question" | "scope">) => JSON.stringify([question, scope]);

  // ---- running ----

  function launch(report: Report, progress: Progress, release: () => void, prepare: Prepare): Run {
    const run = new Run(report, progress, { engine, ask, wait, onChange: emit });
    const entry: Live = { run, next: prepare, done: Promise.resolve() };
    live.set(report.id, entry);
    entry.done = (async () => {
      try {
        while (entry.next) {
          const work = entry.next;
          entry.next = null;
          run.restart();
          const stop = await run.work(work);
          if (stop && stop.state !== "removed" && !entry.next)
            await run.save({ state: stop.state, error: stop.error }).catch(() => {});
        }
      } finally {
        live.delete(report.id);
        release();
      }
    })();
    return run;
  }

  async function carryOn(id: string, wanted: (report: Report) => boolean, prepare: Prepare): Promise<void> {
    const current = live.get(id);
    if (current) {
      const { report, stop } = current.run;
      const busy = report.state === "running" && !stop;
      if (busy || current.next || !wanted(report)) return;
      current.next = prepare;
      return void (await current.run.save({ state: "running", error: undefined }));
    }
    if (opening.has(id)) return;
    opening.add(id);
    try {
      const seen = await get(id);
      if (!seen) throw new Error("This report no longer exists.");
      if (!wanted(seen)) return;
      await checkVault(seen);
      // a paused report that is still locked is only waiting for its last answers
      const release = await lockReport(id, { wait: seen.state !== "running" });
      if (!release) throw new Error(ELSEWHERE);
      const report = await getReport(id);
      if (!report || !wanted(report)) return release();
      const progress = await readState<Progress>(progressKey(id));
      launch({ ...report, vaultId: deps.vaultId }, progress ?? freshProgress(report.state !== "done"), release, prepare);
    } finally {
      opening.delete(id);
    }
  }

  /** Reports made on another device carry another id for the same vault, so there the name has to do. */
  async function checkVault(report: Report): Promise<void> {
    if (report.vaultId === deps.vaultId) return;
    const vaults = await transact<{ id: string }[] | undefined>([HANDLES_STORE], "readonly", (tx) =>
      tx.objectStore(HANDLES_STORE).get("vaults"),
    );
    const fromHere = vaults?.some((v) => v.id === report.vaultId);
    if (fromHere || report.vaultLabel !== deps.vaultLabel)
      throw new Error(`This report is about the vault "${report.vaultLabel}". Open that vault to continue.`);
  }

  // ---- what each kind of start changes ----

  const waitingIn = (run: Run) =>
    run.report.notes
      .filter((n) => n.status === "waiting")
      .map((n) => ({ tokens: run.known.get(n.path)?.tokens ?? 0 }));

  async function lookUpNotes(run: Run) {
    run.known = new Map((await listAll(engine)).map((n) => [n.path, n]));
  }

  /** Keeps to the model the user agreed to, unless it can't be used. */
  async function settleModel(run: Run): Promise<boolean> {
    await ensureCatalog();
    const { model } = run.report;
    const gone = getCatalogState().models.length > 0 && !findModel(model);
    if (!run.progress.modelRefused && !gone) return false;
    const chosen = resolveModel(deps.getModel());
    run.progress = { ...run.progress, modelRefused: false };
    if (chosen === model || chosen === AUTO_FREE) return false;
    run.report = { ...run.report, model: chosen };
    return true;
  }

  const continuing: Prepare = async (run) => {
    if (run.progress.recheck) return rereading(run);
    await lookUpNotes(run);
    const changed = await settleModel(run);
    if (changed || !run.progress.limit) run.setLimit(waitingIn(run));
    await run.save();
  };

  const retrying: Prepare = async (run) => {
    await lookUpNotes(run);
    await settleModel(run);
    run.report = { ...run.report, notes: run.report.notes.map((n) => (n.status === "failed" ? unread(n.path) : n)) };
    run.setLimit(waitingIn(run));
    await run.save();
  };

  const rereading: Prepare = async (run) => {
    run.progress = { ...run.progress, recheck: true };
    await run.save();
    await engine.sync().catch(() => {});
    await lookUpNotes(run);
    await settleModel(run);
    const { question, scope, notes: before } = run.report;
    const { leftOut } = run.progress;
    const { notes: found, unlisted } = await findNotes(engine, question, scope);
    // a note picked by name that is gone has been deleted; one the index couldn't read hasn't
    const wanted = [...found, ...(scope.kind === "notes" ? [] : unlisted)].filter((n) => !leftOut.includes(n.path));
    if (wanted.length === 0) throw new Error("No notes match this report any more. The last version is kept.");
    const old = new Map(before.map((n) => [n.path, n]));
    const notes: NoteResult[] = [];
    for (const { path } of wanted) {
      const last = old.get(path);
      const same = last?.status === "read" && (await stillSays(run, path, last.hash));
      if (run.stop) return;
      notes.push(same ? last : unread(path));
    }
    const changed = notes.length !== before.length || notes.some((n) => n.status === "waiting");
    run.progress = { ...run.progress, stale: run.progress.stale || changed, recheck: false };
    run.report = { ...run.report, notes };
    run.setLimit(waitingIn(run));
    await run.save();
  };

  /** A note that can't be read counts as changed, so that reading it reports why. */
  async function stillSays(run: Run, path: string, hash: string): Promise<boolean> {
    try {
      return (await hashOf(await readWhole(engine, path))) === hash;
    } catch (err) {
      // without the folder nothing is known to have changed, so keep everything
      if (await run.vaultLost(err)) throw err;
      return false;
    }
  }

  // ---- reports ----

  /** A report left "running" by a closed tab is really paused. */
  async function settle(report: Report): Promise<Report | null> {
    const mine = live.get(report.id);
    if (mine) return mine.run.report;
    if (report.state !== "running" || (await isLocked(report.id))) return report;
    return updateReport(report.id, (now) =>
      now.state === "running" && now.updatedAt === report.updatedAt ? { ...now, state: "paused" } : null,
    );
  }

  async function get(id: string): Promise<Report | null> {
    const report = live.get(id)?.run.report ?? (await getReport(id));
    return report && settle(report);
  }

  return {
    async plan(question, scope) {
      if (!question.trim()) throw new Error("Type a question first.");
      await ensureCatalog();
      const plan = await planRun(engine, question.trim(), scope, resolveModel(deps.getModel()));
      listed.set(planKey(plan), plan.notes.map((n) => n.path));
      return plan;
    },

    async start(plan) {
      if (plan.notes.length === 0) throw new Error("There are no notes to read. Choose a different folder, tag or date.");
      const paths = plan.notes.map((n) => n.path);
      const now = Date.now();
      const report: Report = {
        id: crypto.randomUUID(),
        title: titleFor(plan.question),
        question: plan.question,
        scope: plan.scope.kind === "notes" ? { kind: "notes", paths } : plan.scope,
        model: plan.model,
        vaultId: deps.vaultId,
        vaultLabel: deps.vaultLabel,
        state: "running",
        notes: paths.map(unread),
        droppedQuotes: 0,
        markdown: "",
        estimatedCost: plan.estimatedCost,
        cost: 0,
        createdAt: now,
        updatedAt: now,
      };
      const release = await lockReport(report.id);
      if (!release) throw new Error(ELSEWHERE);
      const leftOut = (listed.get(planKey(plan)) ?? []).filter((p) => !paths.includes(p));
      const run = launch(report, { ...freshProgress(true), leftOut }, release, async (run) => {
        run.known = new Map(plan.notes.map((n) => [n.path, n]));
        run.setLimit(plan.notes, plan.estimatedCost);
        await run.save();
      });
      await run.saving;
      return report.id;
    },

    async pause(id) {
      const mine = live.get(id);
      if (!mine) {
        const report = await get(id);
        if (report?.state === "running") throw new Error(ELSEWHERE);
        return;
      }
      mine.next = null;
      mine.run.halt({ state: "paused" });
      await mine.run.save({ state: mine.run.stop!.state === "over-budget" ? "over-budget" : "paused" });
    },

    resume: (id) => carryOn(id, (r) => r.state !== "done", continuing),
    retryFailed: (id) => carryOn(id, (r) => r.notes.some((n) => n.status === "failed"), retrying),
    rerun: (id) => carryOn(id, () => true, rereading),

    async list() {
      const reports = await Promise.all((await listReports()).map(settle));
      return reports.filter((r) => r !== null);
    },
    get,

    async rename(id, title) {
      const next = title.trim();
      if (!next) return;
      const mine = live.get(id);
      if (mine) return mine.run.save({ title: next });
      const saved = await updateReport(id, (r) => ({ ...r, title: next }));
      if (saved) emit(saved);
    },

    async remove(id) {
      const mine = live.get(id);
      if (mine) {
        mine.next = null;
        mine.run.drop();
        await mine.done;
      }
      const report = await get(id);
      const release = await lockReport(id, { wait: report?.state !== "running" || !!mine });
      if (!release) throw new Error(ELSEWHERE);
      await deleteReport(id);
      await writeState(progressKey(id), undefined);
      release();
    },

    exportMarkdown,
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

function titleFor(question: string): string {
  const letters = [...question.replace(/\s+/g, " ")];
  return letters.length > TITLE_LENGTH ? `${letters.slice(0, TITLE_LENGTH).join("")}…` : letters.join("");
}

const unread = (path: string): NoteResult => ({ path, hash: "", status: "waiting", findings: [] });

const freshProgress = (stale: boolean): Progress => ({
  limit: null,
  tokens: 0,
  leftOut: [],
  stale,
  modelRefused: false,
  recheck: false,
});
