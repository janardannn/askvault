"use client";

import { useEffect, useMemo, useState } from "react";
import { count, folderOf, money, plural, shortDate } from "@/app/lib/format";
import { hasFilters } from "@/app/lib/filters";
import { estimate } from "@/lib/analysis/plan";
import type { PlannedNote, RunPlan, Scope } from "@/lib/analysis/types";
import { findModel, labelFor } from "@/lib/catalog";
import type { Filters } from "@/lib/engine/protocol";
import { useActions } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useCatalog } from "@/lib/use-catalog";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import type { ScopeKind } from "../chat/Composer";
import { FilterButton, FilterChips } from "../chat/FilterBar";
import { Empty, Loading, Segmented } from "../ui/controls";
import { Icon } from "../ui/Icon";

type Sort = "date" | "size" | "name";
const SHOWN = 200;
const SORTS: Record<Sort, (a: PlannedNote, b: PlannedNote) => number> = {
  date: (a, b) => b.date.localeCompare(a.date),
  size: (a, b) => b.tokens - a.tokens,
  name: (a, b) => a.path.localeCompare(b.path),
};

/** The last look before a thorough run. Nothing is sent until Start. */
export function ReviewView({
  question,
  scope: initial,
  model,
  onBack,
}: {
  question: string;
  scope: Scope;
  model: string;
  onBack: () => void;
}) {
  const { analysis } = useWorkspace();
  const { openReport } = useActions();
  const [kind, setKind] = useState<ScopeKind>(initial.kind === "filters" ? "filters" : "relevant");
  const [filters, setFilters] = useState<Filters>((initial.kind !== "notes" && initial.filters) || {});
  const [plan, setPlan] = useState<RunPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setPlan(null);
    setError(null);
    analysis.plan(question, { kind, filters }).then(
      (p) => {
        if (!live) return;
        setPlan(p);
        announce(`${plural(p.notes.length, "note")} to review`);
      },
      (err) => live && setError(err instanceof Error ? err.message : "The notes couldn't be listed."),
    );
    return () => {
      live = false;
    };
    // the price depends on the model, so a change of model needs a new plan
  }, [analysis, question, kind, filters, model, attempt]);

  const chosen = useMemo(() => plan?.notes.filter((n) => !removed.has(n.path)) ?? [], [plan, removed]);
  const tokens = chosen.reduce((sum, n) => sum + n.tokens, 0);
  // writing the report costs about the same for any number of notes, so a share of the total won't do
  const cost = !plan ? null : chosen.length === plan.notes.length ? plan.estimatedCost : estimate(chosen, plan.model).cost;

  async function start() {
    if (!plan) return;
    setStarting(true);
    try {
      openReport(await analysis.start({ ...plan, notes: chosen, tokens, estimatedCost: cost }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The analysis couldn't start.");
      setStarting(false);
    }
  }

  return (
    <div className="view review" role="region" aria-label="Review before starting">
      <div className="stream">
        <div className="column">
          <button type="button" className="text-btn back" onClick={onBack}>
            <Icon name="left" size={14} />
            Back to the question
          </button>
          <h2>{question}</h2>
          <div className="review-scope">
            <Segmented
              label="Notes to read"
              value={kind}
              onChange={setKind}
              options={[
                { id: "relevant", label: "Notes that look relevant" },
                { id: "filters", label: hasFilters(filters) ? "All notes in the filter" : "All notes" },
              ]}
            />
            <FilterButton filters={filters} onChange={setFilters} />
          </div>
          <FilterChips filters={filters} onChange={setFilters} />

          {error ? (
            <Empty title="This can’t be planned right now">
              {error}{" "}
              <button type="button" className="text-btn" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </Empty>
          ) : !plan ? (
            <Loading label={kind === "relevant" ? "Finding the notes that look relevant" : "Listing the notes"} />
          ) : !plan.notes.length ? (
            <Empty title="No notes to read">
              {kind === "relevant" ? "The search found nothing for this question. Try other words, or choose all notes." : "No notes match these filters. Remove one to see more."}
            </Empty>
          ) : (
            <PlanList notes={plan.notes} removed={removed} onRemoved={setRemoved} />
          )}
        </div>
      </div>
      {plan && plan.notes.length > 0 && !error && (
        <div className="dock column">
          <div className="review-foot">
            <div className="review-sum" role="status">
              <strong>
                {plural(chosen.length, "note")}, about {count(tokens)} tokens, {cost === null ? "price unknown" : cost === 0 ? "free with this model" : `about ${money(cost)}`}
              </strong>
              <span>{explainCost(plan.model, cost)}</span>
            </div>
            <button type="button" className="primary" disabled={!chosen.length || starting} onClick={start}>
              {starting ? "Starting" : "Start reading"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function explainCost(model: string, cost: number | null): string {
  const to = `These notes go in full to ${labelFor(model)}${findModel(model) ? ` from ${findModel(model)!.provider}` : ""}.`;
  if (cost === null) return `${to} Its price isn’t known, so there is no estimate in dollars. The run stops and asks if it uses 25% more tokens than expected.`;
  return cost === 0 ? to : `${to} The run stops and asks if it goes 25% over.`;
}

function PlanList({
  notes,
  removed,
  onRemoved,
}: {
  notes: PlannedNote[];
  removed: ReadonlySet<string>;
  onRemoved: (r: ReadonlySet<string>) => void;
}) {
  const { openNote } = useActions();
  const { notes: metas } = useVault();
  useCatalog(); // model names appear once the list has loaded
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("date");
  const [shown, setShown] = useState(SHOWN);
  const sizes = useMemo(() => new Map(metas?.map((m) => [m.path, m.sizeKB])), [metas]);

  const q = query.trim().toLowerCase();
  const list = useMemo(() => notes.filter((n) => n.path.toLowerCase().includes(q)).sort(SORTS[sort]), [notes, q, sort]);
  const set = (paths: string[], keep: boolean) => {
    const next = new Set(removed);
    for (const p of paths) if (keep) next.delete(p); else next.add(p);
    onRemoved(next);
  };
  const kept = list.filter((n) => !removed.has(n.path)).length;

  return (
    <section aria-label="Notes to read">
      <div className="plan-tools">
        <input type="search" className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Find in ${plural(notes.length, "note")}`} aria-label="Find in these notes" />
        <label className="plan-sort">
          Sort by
          <select className="field" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="date">Newest first</option>
            <option value="size">Largest first</option>
            <option value="name">Name</option>
          </select>
        </label>
      </div>
      <div className="plan-head">
        <label>
          <input
            type="checkbox"
            checked={list.length > 0 && kept === list.length}
            ref={(el) => {
              if (el) el.indeterminate = kept > 0 && kept < list.length;
            }}
            onChange={(e) => set(list.map((n) => n.path), e.target.checked)}
          />
          {count(kept)} of {count(list.length)} chosen
        </label>
        <span>Date</span>
        <span>Size</span>
        <span>Tokens</span>
      </div>
      <ul className="plan-list">
        {list.slice(0, shown).map((n) => (
          <li key={n.path} className={removed.has(n.path) ? "off" : ""}>
            <input type="checkbox" aria-label={`Read ${n.path}`} checked={!removed.has(n.path)} onChange={(e) => set([n.path], e.target.checked)} />
            <button type="button" className="plan-name" title={`Preview ${n.path}`} onClick={() => openNote({ path: n.path })}>
              <span className="lib-title">{n.title}</span>
              <span className="lib-meta">{folderOf(n.path)}</span>
            </button>
            <span>{shortDate(n.date) || "Unknown"}</span>
            <span>{sizes.has(n.path) ? `${sizes.get(n.path)} KB` : ""}</span>
            <span>{count(n.tokens)}</span>
          </li>
        ))}
      </ul>
      {list.length > shown && (
        <button type="button" className="ghost-sm" onClick={() => setShown(list.length)}>
          Show all {count(list.length)}
        </button>
      )}
    </section>
  );
}
