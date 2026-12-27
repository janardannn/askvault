"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useModelOrigin } from "@/app/lib/companies";
import { count, folderOf, plural, price, shortDate } from "@/app/lib/format";
import { hasFilters } from "@/app/lib/filters";
import { estimate } from "@/lib/analysis/plan";
import type { PlannedNote, RunPlan, Scope } from "@/lib/analysis/types";
import type { Filters } from "@/lib/engine/protocol";
import { useActions } from "@/lib/use-actions";
import { announce } from "@/lib/use-announce";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import type { ScopeKind } from "../chat/Composer";
import { FilterButton, FilterChips } from "../chat/FilterBar";
import { Empty, Loading, Segmented } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { Unsure } from "./Unsure";

type Sort = "match" | "date" | "size" | "name";
const SHOWN = 200;
const SORTS: Record<Sort, (a: PlannedNote, b: PlannedNote) => number> = {
  match: () => 0, // the order they come in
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
  const [kind, setKind] = useState<ScopeKind>(initial.kind === "notes" ? "linked" : initial.kind);
  const linked = initial.kind === "notes" ? initial : null;
  const [filters, setFilters] = useState<Filters>((initial.kind !== "notes" && initial.filters) || {});
  const [plan, setPlan] = useState<RunPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  // what was ticked or unticked by hand, which outlives a new plan
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setPlan(null);
    setError(null);
    analysis.plan(question, kind === "linked" ? linked! : { kind, filters }, model).then(
      (p) => {
        if (!live) return;
        setPlan(p);
        const none = !p.notes.length && p.maybe?.length;
        const ticked = p.maybe?.filter((n) => choices.get(n.path)).length;
        announce(none ? `It isn’t clear which notes you mean. ${plural(none, "note")} listed, ${ticked ? `${count(ticked)} ticked` : "none ticked yet"}.` : `${plural(p.notes.length, "note")} to review`);
      },
      (err) => live && setError(err instanceof Error ? err.message : "The notes couldn't be listed."),
    );
    return () => {
      live = false;
    };
    // the price depends on the model, so a change of model needs a new plan
  }, [analysis, question, kind, linked, filters, model, attempt]);

  const { chosen, removed } = useMemo(() => {
    const maybe = new Set(plan?.maybe?.map((n) => n.path));
    const all = [...(plan?.notes ?? []), ...(plan?.maybe ?? [])];
    const wanted = (n: PlannedNote) => choices.get(n.path) ?? !maybe.has(n.path);
    return { chosen: all.filter(wanted), removed: new Set(all.filter((n) => !wanted(n)).map((n) => n.path)) };
  }, [plan, choices]);
  const untouched = !!plan && chosen.length === plan.notes.length && plan.notes.every((n) => !removed.has(n.path));
  const tokens = chosen.reduce((sum, n) => sum + n.tokens, 0);
  // writing the report costs about the same for any number of notes, so a share of the total won't do
  const cost = !plan ? null : untouched ? plan.estimatedCost : estimate(chosen, plan.model, plan.question).cost;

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
                ...(linked ? [{ id: "linked" as const, label: "Notes I linked" }] : []),
                { id: "relevant", label: "Notes that look relevant" },
                { id: "filters", label: hasFilters(filters) ? "All notes in the filter" : "All notes" },
              ]}
            />
            {kind !== "linked" && <FilterButton filters={filters} onChange={setFilters} />}
          </div>
          {kind !== "linked" && <FilterChips filters={filters} onChange={setFilters} />}
          <Unsure of={plan} />

          {error ? (
            <Empty title="This can’t be planned right now">
              {error}{" "}
              <button type="button" className="text-btn" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </Empty>
          ) : !plan ? (
            <Loading label={kind === "relevant" ? "Finding the notes that look relevant" : "Listing the notes"} />
          ) : !plan.notes.length && !plan.maybe?.length ? (
            <Empty title="No notes to read">
              {kind === "relevant" ? "No note seems to be about this question. Try other words, or choose all notes." : "No notes match these filters. Remove one to see more."}
            </Empty>
          ) : (
            <PlanList
              key={kind}
              notes={plan.notes}
              maybe={plan.maybe ?? []}
              ranked={kind === "relevant"}
              removed={removed}
              onChoose={(paths, keep) => setChoices((c) => new Map([...c, ...paths.map((p) => [p, keep] as const)]))}
            />
          )}
        </div>
      </div>
      {plan && plan.notes.length + (plan.maybe?.length ?? 0) > 0 && !error && (
        <div className="dock column">
          <div className="review-foot">
            <div className="review-sum" role="status">
              <strong>
                {plural(chosen.length, "note")}, about {count(tokens)} tokens, {price(cost)}
              </strong>
              <Recipient model={plan.model} cost={cost} />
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

function Recipient({ model, cost }: { model: string; cost: number | null }) {
  const origin = useModelOrigin(model);
  return (
    <span>
      These notes go in full to {origin}
      {cost === null && " The price of this model isn’t known, so there is no estimate in dollars. The run stops and asks if it uses 25% more tokens than expected."}
      {!!cost && " The run stops and asks if it goes 25% over."}
    </span>
  );
}

function PlanList({
  notes: likely,
  maybe,
  ranked,
  removed,
  onChoose,
}: {
  notes: PlannedNote[];
  /** Weaker matches. They start out unticked, and out of sight when there are better ones. */
  maybe: PlannedNote[];
  ranked: boolean;
  removed: ReadonlySet<string>;
  onChoose: (paths: string[], keep: boolean) => void;
}) {
  const { openNote } = useActions();
  const { notes: metas } = useVault();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>(ranked ? "match" : "date");
  const [asked, setMore] = useState(false);
  const more = asked || !likely.length;
  const notes = useMemo(() => (more ? [...likely, ...maybe] : likely), [likely, maybe, more]);
  const [shown, setShown] = useState(SHOWN);
  const sizes = useMemo(() => new Map(metas?.map((m) => [m.path, m.sizeKB])), [metas]);

  const q = query.trim().toLowerCase();
  const list = useMemo(() => notes.filter((n) => n.path.toLowerCase().includes(q)).sort(SORTS[sort]), [notes, q, sort]);
  const kept = list.filter((n) => !removed.has(n.path)).length;

  // the button that shows the weaker matches goes away, and they can be further up
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!asked) return;
    const weak = new Set(maybe.map((n) => n.path));
    const at = list.slice(0, shown).findIndex((n) => weak.has(n.path));
    const boxes = box.current?.querySelectorAll<HTMLInputElement>(".plan-list input");
    (boxes?.[at] ?? box.current?.querySelector("input"))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  return (
    <section ref={box} aria-label="Notes to read">
      {!likely.length && <p className="side-note plan-none">It isn’t clear which notes you mean, so none were ticked for you. These come closest. A name or a date in your question helps.</p>}
      <div className="plan-tools">
        <input type="search" className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Find in ${plural(notes.length, "note")}`} aria-label="Find in these notes" />
        <label className="plan-sort">
          Sort by
          <select className="field" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {ranked && <option value="match">Best match first</option>}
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
            onChange={(e) => onChoose(list.map((n) => n.path), e.target.checked)}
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
            <input type="checkbox" aria-label={`Read ${n.path}`} checked={!removed.has(n.path)} onChange={(e) => onChoose([n.path], e.target.checked)} />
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
      {!more && maybe.length > 0 && (
        <button type="button" className="ghost-sm" onClick={() => setMore(true)}>
          Show {plural(maybe.length, "weaker match", "weaker matches")}
        </button>
      )}
    </section>
  );
}
