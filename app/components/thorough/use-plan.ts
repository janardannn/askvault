"use client";

import { useEffect, useMemo, useState } from "react";
import { estimate } from "@/lib/analysis/plan";
import type { PlannedNote, RunPlan } from "@/lib/analysis/types";
import { excludedIn, useSettings } from "@/lib/settings";
import type { Thorough } from "@/lib/thorough";
import { useWorkspace } from "@/lib/use-workspace";

export interface Planned {
  plan: RunPlan | null;
  /** Why there is no plan, written for the person. */
  error: string | null;
  retry: () => void;
  likely: PlannedNote[];
  /** Weaker matches. They start out unticked, and out of sight when there are better ones. */
  maybe: PlannedNote[];
  chosen: PlannedNote[];
  /** Paths of the listed notes that aren't ticked. */
  removed: ReadonlySet<string>;
  /** What was listed is what is ticked. */
  untouched: boolean;
  tokens: number;
  cost: number | null;
}

const NONE: PlannedNote[] = [];

/** The notes a thorough question would read and the price, worked out on this computer. Nothing is sent for reading. */
export function usePlan(question: string, { scope, on, off }: Thorough, model: string, wanted: boolean): Planned {
  const { analysis, vaultId } = useWorkspace();
  const leftOut = excludedIn(useSettings(), vaultId).join("\n");
  const [plan, setPlan] = useState<RunPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    setPlan(null);
    setError(null);
    analysis.plan(question, scope, model).then(
      (p) => live && setPlan(p),
      (err) => live && setError(err instanceof Error ? err.message : "The notes couldn’t be listed."),
    );
    return () => {
      live = false;
    };
    // the price depends on the model, so a change of model needs a new plan. So does a folder that is left out from now on
  }, [analysis, question, scope, model, attempt, wanted, leftOut]);

  return useMemo(() => {
    const [likely, maybe] = [plan?.notes ?? NONE, plan?.maybe ?? NONE];
    const [ticked, unticked, weak] = [new Set(on), new Set(off), new Set(maybe.map((n) => n.path))];
    const isChosen = ({ path }: PlannedNote) => ticked.has(path) || (!unticked.has(path) && !weak.has(path));
    const all = [...likely, ...maybe];
    const chosen = all.filter(isChosen);
    const removed = new Set(all.filter((n) => !isChosen(n)).map((n) => n.path));
    const untouched = chosen.length === likely.length && likely.every((n) => !removed.has(n.path));
    return {
      plan, error, retry: () => setAttempt((n) => n + 1), likely, maybe, chosen, removed, untouched,
      tokens: chosen.reduce((sum, n) => sum + n.tokens, 0),
      // writing the report costs about the same for any number of notes, so a share of the total won't do
      cost: !plan ? null : untouched ? plan.estimatedCost : estimate(chosen, plan.model, plan.question).cost,
    };
  }, [plan, error, on, off]);
}
