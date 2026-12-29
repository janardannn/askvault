"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { hasFilters } from "@/app/lib/filters";
import { count, folderOf, plural, price, shortDate } from "@/app/lib/format";
import type { PlannedNote } from "@/lib/analysis/types";
import { usePrices } from "@/lib/settings";
import type { Thorough } from "@/lib/thorough";
import { useActions } from "@/lib/use-actions";
import { FilterButton, FilterChips } from "../chat/FilterBar";
import { Empty, Loading, Segmented } from "../ui/controls";
import { Icon, IconButton } from "../ui/Icon";
import { Unsure } from "./Unsure";
import type { Planned } from "./use-plan";

type Sort = "match" | "date" | "size" | "name";
const SHOWN = 200;
const SORTS: Record<Sort, (a: PlannedNote, b: PlannedNote) => number> = {
  match: () => 0, // the order they come in
  date: (a, b) => b.date.localeCompare(a.date),
  size: (a, b) => b.tokens - a.tokens,
  name: (a, b) => a.path.localeCompare(b.path),
};

/** The notes a thorough question would read, in the side panel. What is ticked counts in the chat right away. */
export function NotesToRead({ data, planned, starting, problem, onChange, onStart }: { data: Thorough; planned: Planned; starting: boolean; /** Why it couldn't start. */ problem: string | null; onChange: (data: Thorough) => void; onStart: () => void }) {
  const { scope, linked } = data;
  const { plan, error, retry, chosen, tokens, cost } = planned;
  const prices = usePrices();
  const filters = (scope.kind === "notes" ? data.limits : scope.filters) ?? {};
  const setFilters = (next: typeof filters) => onChange({ ...data, scope: { kind: scope.kind === "filters" ? "filters" : "relevant", filters: next } });
  return (
    <section className="to-read" aria-label="Notes to read">
      <div className="to-read-top">
        <div className="to-read-scope">
          <Segmented
            label="Which notes"
            value={scope.kind}
            onChange={(kind) => onChange({ ...data, limits: filters, scope: kind === "notes" ? { kind, paths: linked ?? [] } : { kind, filters } })}
            options={[
              ...(linked ? [{ id: "notes" as const, label: "Linked", hint: "The notes you linked to the question" }] : []),
              { id: "relevant" as const, label: "Look relevant", hint: "Notes that are about your question" },
              { id: "filters" as const, label: hasFilters(filters) ? "All in the filter" : "All notes", hint: "Every note, limited only by the filter" },
            ]}
          />
          {scope.kind !== "notes" && <FilterButton filters={filters} onChange={setFilters} />}
        </div>
        {scope.kind !== "notes" && <FilterChips filters={filters} onChange={setFilters} />}
        <Unsure of={plan} />
      </div>
      {error ? (
        <Empty title="This can’t be planned right now">
          {error}{" "}
          <button type="button" className="text-btn" onClick={retry}>
            Try again
          </button>
        </Empty>
      ) : !plan ? (
        <Loading label={scope.kind === "relevant" ? "Finding the notes that look relevant" : "Listing the notes"} />
      ) : !plan.notes.length && !plan.maybe?.length ? (
        <Empty title="No notes to read">
          {scope.kind === "relevant" ? "No note seems to be about this question. Try other words, or choose all notes." : "No notes match these filters. Remove one to see more."}
        </Empty>
      ) : (
        <List key={scope.kind} data={data} planned={planned} onChange={onChange} />
      )}
      {!!plan && plan.notes.length + (plan.maybe?.length ?? 0) > 0 && !error && (
        <div className="to-read-foot">
          {problem && (
            <p className="plan-problem" role="alert">
              <Icon name="warning" size={14} />
              {problem}
            </p>
          )}
          <span role="status">
            <strong>
              {chosen.length ? `${plural(chosen.length, "note")}${prices ? `, ${price(cost)}` : ""}` : "No notes chosen"}
            </strong>
            {chosen.length ? `about ${count(tokens)} tokens` : "Tick the ones to read"}
          </span>
          <button type="button" className="primary-sm" disabled={!chosen.length || starting} onClick={onStart}>
            {starting ? "Starting" : "Start reading"}
          </button>
        </div>
      )}
    </section>
  );
}

function List({ data, planned, onChange }: { data: Thorough; planned: Planned; onChange: (data: Thorough) => void }) {
  const { openNote } = useActions();
  const { likely, maybe, removed } = planned;
  const ranked = data.scope.kind === "relevant";
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>(ranked ? "match" : "date");
  const [asked, setMore] = useState(false);
  const [had] = useState(() => maybe.some((n) => !removed.has(n.path))); // one that is ticked must be there to untick
  const more = asked || had || !likely.length;
  const notes = useMemo(() => (more ? [...likely, ...maybe] : likely), [likely, maybe, more]);
  const [shown, setShown] = useState(SHOWN);

  const q = query.trim().toLowerCase();
  const list = useMemo(() => notes.filter((n) => n.path.toLowerCase().includes(q)).sort(SORTS[sort]), [notes, q, sort]);
  const kept = list.filter((n) => !removed.has(n.path)).length;

  function choose(paths: string[], keep: boolean) {
    const these = new Set(paths);
    const without = (all: string[] = []) => all.filter((p) => !these.has(p));
    onChange({ ...data, on: keep ? [...without(data.on), ...paths] : without(data.on), off: keep ? without(data.off) : [...without(data.off), ...paths] });
  }

  // the button that shows the weaker matches goes away, and they can be further up
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!asked) return;
    const weak = new Set(maybe.map((n) => n.path));
    const at = list.slice(0, shown).findIndex((n) => weak.has(n.path));
    const boxes = box.current?.querySelectorAll<HTMLInputElement>(".plan-list input");
    (boxes?.[at] ?? box.current?.querySelector("input"))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  return (
    <div ref={box} className="to-read-list">
      {!likely.length && <p className="side-note plan-none">It isn’t clear which notes you mean, so none were ticked for you. These come closest. A name or a date in your question helps.</p>}
      <div className="plan-tools">
        <input type="search" className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Find in ${plural(notes.length, "note")}`} aria-label="Find in these notes" />
        <select className="field" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          {ranked && <option value="match">Best match first</option>}
          <option value="date">Newest first</option>
          <option value="size">Largest first</option>
          <option value="name">Name</option>
        </select>
      </div>
      <div className="plan-head">
        <label>
          <input
            type="checkbox"
            checked={list.length > 0 && kept === list.length}
            ref={(el) => {
              if (el) el.indeterminate = kept > 0 && kept < list.length;
            }}
            onChange={(e) => choose(list.map((n) => n.path), e.target.checked)}
          />
          {count(kept)} of {count(list.length)} chosen
        </label>
        <span>Tokens</span>
      </div>
      <div className="plan-scroll">
        <ul className="plan-list">
          {list.slice(0, shown).map((n) => (
            <li key={n.path} className={removed.has(n.path) ? "off" : ""}>
              <label title={n.path}>
                <input type="checkbox" aria-label={`Read ${n.path}`} checked={!removed.has(n.path)} onChange={(e) => choose([n.path], e.target.checked)} />
                <span className="lib-text">
                  <span className="lib-title">{n.title}</span>
                  <span className="lib-meta">{[folderOf(n.path), shortDate(n.date)].filter(Boolean).join(", ")}</span>
                </span>
              </label>
              <span>{count(n.tokens)}</span>
              <IconButton icon="eye" size={15} label={`Preview ${n.path}`} title="Preview" onClick={() => openNote({ path: n.path })} />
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
      </div>
    </div>
  );
}
