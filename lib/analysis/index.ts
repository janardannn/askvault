/** Thorough mode: keeps track of the runs, and of which tab each one belongs to. */

import { ensureCatalog, resolveModel } from "../catalog";
import { HANDLES_STORE, readState, transact, writeState } from "../db";
import type { Engine } from "../engine/protocol";
import { deleteReport, getReport, listReports, updateReport } from "../reports";
import { openRouterAsk, type Ask } from "./ask";
import { exportMarkdown } from "./export";
import { hasNotesOf } from "./same-vault";
import { isLocked, lockReport } from "./lock";
import { allowedBy, checkAgreed, lookAhead, type Start } from "./next";
import { estimate, planRun } from "./plan";
import { freshProgress, progressKey, Run, unread, type Allowance, type Progress } from "./run";
import type { Analysis, NextRun, Report, RunPlan } from "./types";

const ELSEWHERE = "This report is being worked on in another tab.";
const GONE = "This report no longer exists.";
const TITLE_LENGTH = 60;

interface Live {
  run: Run;
  again: boolean; // go on once requests from before a pause are in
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
    /** Folders whose notes and quotes must not be sent. */
    getLeftOut: () => string[];
  },
  {
    ask = openRouterAsk(deps),
    wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
  }: { ask?: Ask; wait?: (ms: number) => Promise<void> } = {},
): Analysis {
  const { engine } = deps;
  const live = new Map<string, Live>();
  const proceeding = new Set<string>(); // taken out again when the user pauses or deletes the report
  const calledOff = new Set<string>(); // paused since its next step was last looked at
  const awaited = new Set<string>(); // worked on in another tab
  const listeners = new Set<(report: Report) => void>();
  // what each plan listed, to tell which notes the user took out before starting
  const listed = new Map<string, string[]>();

  const emit = (report: Report) => listeners.forEach((l) => l(report));
  const planKey = ({ question, scope }: Pick<RunPlan, "question" | "scope">) => JSON.stringify([question, scope]);

  // ---- running ----

  function launch({ report, progress, known }: Start, allowed: Allowance | null, release: () => void): Run {
    const run = new Run(report, progress, { engine, ask, wait, getLeftOut: deps.getLeftOut, onChange: emit });
    run.known = known;
    if (allowed) run.allow(allowed);
    const entry: Live = { run, again: false, done: Promise.resolve() };
    live.set(report.id, entry);
    entry.done = (async () => {
      try {
        do {
          entry.again = false;
          run.restart();
          const stop = await run.work();
          if (stop && stop.state !== "removed" && !entry.again)
            await run.save({ state: stop.state, error: stop.error }).catch(() => {});
        } while (entry.again);
      } finally {
        live.delete(report.id);
        release();
      }
    })();
    return run;
  }

  /** One of this browser's other vaults. On another device the same vault has another id, so an unknown one says nothing. */
  async function isOtherVault(id: string): Promise<boolean> {
    if (id === deps.vaultId) return false;
    const vaults = await transact<{ id: string }[] | undefined>([HANDLES_STORE], "readonly", (tx) => tx.objectStore(HANDLES_STORE).get("vaults"));
    return !!vaults?.some((v) => v.id === id);
  }

  /** Reports made on another device carry another id for the same vault, so there the name has to do. After a move or a new name here, the notes decide. */
  async function checkVault(report: Report): Promise<void> {
    if (report.vaultId === deps.vaultId) return;
    if (report.vaultLabel === deps.vaultLabel && !(await isOtherVault(report.vaultId))) return;
    if (!(await hasNotesOf(engine, report, deps.getLeftOut())))
      throw new Error(`This report is about the vault "${report.vaultLabel}". Open that vault to continue, or ask your question again here.`);
  }

  const isGoing = ({ run, again }: Live) => again || (run.report.state === "running" && !run.stop);

  const loadProgress = async (id: string): Promise<Progress> => ({ ...freshProgress(), ...(await readState<Progress>(progressKey(id))) });

  /** Goes on with a run whose last requests from before the pause are still out. False when it has just ended. */
  async function goOn(current: Live, agreed: NextRun): Promise<boolean> {
    const { run } = current;
    checkAgreed((await lookAhead(deps, run.report, run.progress, "resume", agreed.model)).next, agreed);
    if (live.get(run.report.id) !== current) return false;
    if (isGoing(current) || !proceeding.has(run.report.id)) return true; // or it was paused or deleted while this was worked out
    run.report = { ...run.report, model: agreed.model };
    run.progress = { ...run.progress, modelRefused: false };
    const allowed = allowedBy(agreed);
    if (allowed) run.allow(allowed);
    current.again = true;
    await run.save({ state: "running", error: undefined });
    return true;
  }

  // ---- reports ----

  /** A report left "running" by a closed tab is really paused. */
  async function settle(report: Report): Promise<Report | null> {
    const mine = live.get(report.id);
    if (mine) return mine.run.report;
    if (report.state !== "running") return report;
    if (await isLocked(report.id)) {
      hearOf(report.id);
      return report;
    }
    return updateReport(report.id, (now) =>
      now.state === "running" && now.updatedAt === report.updatedAt ? { ...now, state: "paused" } : null,
    );
  }

  /** Says how it stands once the other tab stops, which can be long after this one has taken over the vault. */
  function hearOf(id: string): void {
    if (awaited.has(id)) return;
    awaited.add(id);
    void lockReport(id, { wait: true })
      .then(async (release) => {
        awaited.delete(id);
        if (!release) return;
        release();
        const report = await get(id);
        if (report && !live.has(id)) emit(report);
      })
      .catch(() => {});
  }

  async function get(id: string): Promise<Report | null> {
    const report = live.get(id)?.run.report ?? (await getReport(id));
    return report && settle(report);
  }

  return {
    async plan(question, scope, model) {
      if (!question.trim()) throw new Error("Type a question first.");
      await ensureCatalog();
      const plan = await planRun(engine, question.trim(), scope, resolveModel(model ?? deps.getModel()), deps.getLeftOut());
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
        unsure: plan.unsure,
        unchecked: plan.unchecked,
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
      const known = new Map(plan.notes.map((n) => [n.path, n]));
      // taking notes out of the plan lowers the limit too, whatever the plan still says
      const work = estimate(plan.notes, plan.model, plan.question);
      const prices = [work.cost, plan.estimatedCost].filter((c) => c !== null);
      const cost = prices.length ? Math.min(...prices) : null;
      const run = launch({ report, progress: { ...freshProgress(), leftOut }, known }, { cost, tokens: work.tokens }, release);
      await run.saving;
      return report.id;
    },

    async pause(id) {
      proceeding.delete(id);
      calledOff.add(id);
      const mine = live.get(id);
      if (!mine) {
        const report = await get(id);
        if (report?.state === "running") throw new Error(ELSEWHERE);
        if (report) emit(report); // it stopped in another tab, or with one, and the window may not know
        return;
      }
      if (!isGoing(mine) && ["done", "failed"].includes(mine.run.report.state)) return; // it has just ended
      mine.again = false;
      mine.run.halt({ state: "paused" });
      await mine.run.save({ state: mine.run.stop!.state === "over-budget" ? "over-budget" : "paused" });
    },

    async preview(id, step) {
      calledOff.delete(id);
      const report = await get(id);
      if (!report) throw new Error(GONE);
      await checkVault(report);
      const mine = live.get(id);
      if (!mine && report.state === "running") throw new Error(ELSEWHERE);
      return (await lookAhead(deps, report, mine?.run.progress ?? (await loadProgress(id)), step)).next;
    },

    async proceed(id, agreed) {
      if (proceeding.has(id) || calledOff.has(id)) return;
      proceeding.add(id);
      try {
        const mine = live.get(id);
        if (mine && isGoing(mine)) return;
        const ended = mine && ["done", "failed"].includes(mine.run.report.state);
        if (mine && agreed.step === "resume" && !ended) {
          if (await goOn(mine, agreed)) return;
        } else await mine?.done;

        const seen = await get(id);
        if (!seen) throw new Error(GONE);
        await checkVault(seen);
        // a paused report that is still locked is only waiting for its last answers
        const release = await lockReport(id, { wait: seen.state !== "running" });
        if (!release) throw new Error(ELSEWHERE);
        try {
          const report = await getReport(id);
          if (!report) throw new Error(GONE);
          const outlook = await lookAhead(deps, report, await loadProgress(id), agreed.step, agreed.model);
          checkAgreed(outlook.next, agreed);
          // it may have been paused or deleted while this was worked out
          if (outlook.idle || !proceeding.has(id)) return release();
          launch(
            {
              known: outlook.known,
              report: { ...outlook.report, model: outlook.next.model, vaultId: deps.vaultId, vaultLabel: deps.vaultLabel },
              progress: { ...outlook.progress, modelRefused: false },
            },
            allowedBy(agreed),
            release,
          );
        } catch (err) {
          release();
          throw err;
        }
      } finally {
        proceeding.delete(id);
      }
    },

    async list() {
      const reports = await Promise.all((await listReports()).map(settle));
      return reports.filter((r) => r !== null);
    },
    get,
    isOtherVault,
    isHere: (report) => checkVault(report).then(() => true, () => false),

    async rename(id, title) {
      const next = title.trim();
      if (!next) return;
      const mine = live.get(id);
      if (mine) return mine.run.save({ title: next });
      const saved = await updateReport(id, (r) => ({ ...r, title: next }));
      if (saved) emit(saved);
    },

    async remove(id) {
      proceeding.delete(id);
      const mine = live.get(id);
      if (mine) {
        mine.again = false;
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
