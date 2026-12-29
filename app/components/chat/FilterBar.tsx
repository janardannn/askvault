"use client";

import { useState } from "react";
import { cleanFilters, datePresets, filterChips } from "@/app/lib/filters";
import { count } from "@/app/lib/format";
import type { Filters } from "@/lib/engine/protocol";
import { useVault } from "@/lib/use-vault";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Popover";
import { Tabs } from "../ui/Tabs";

/** The active limits, each with its own way out. Renders nothing when there are none. */
export function FilterChips({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  const chips = filterChips(filters);
  if (!chips.length) return null;
  return (
    <div className="chips" role="group" aria-label="Only these notes">
      <span className="chips-label">Only</span>
      {chips.map((c) => (
        <span key={c.key} className="chip">
          <Icon name={c.icon} size={13} />
          <span className="chip-text">{c.label}</span>
          <button type="button" aria-label={`Remove ${c.label}`} title={`Remove ${c.label}`} onClick={() => onChange(c.without)}>
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <button type="button" className="chips-clear" onClick={() => onChange({})}>
          Clear all
        </button>
      )}
    </div>
  );
}

type Kind = "folder" | "tags" | "dates";

/** For the list of notes to read, which has its own way to say what is chosen. */
export function FilterButton({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  return (
    <Popover
      label="Choose which notes to use"
      className="filter-picker"
      buttonClass="tool-btn"
      button={
        <>
          <Icon name="filter" size={15} />
          <span>Filter</span>
        </>
      }
    >
      {() => <FilterPicker filters={filters} onChange={(f) => onChange(cleanFilters(f))} />}
    </Popover>
  );
}

export function FilterPicker({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  const [kind, setKind] = useState<Kind>("folder");
  const { facets } = useVault();
  return (
    <>
      <Tabs
        label="Filter by"
        controls="filter-picker-body"
        value={kind}
        onChange={setKind}
        tabs={[
          { id: "folder", label: "Folder", count: facets.folders.length },
          { id: "tags", label: "Tags", count: facets.tags.length },
          { id: "dates", label: "Dates" },
        ]}
      />
      <div id="filter-picker-body" role="tabpanel">
        {kind === "folder" && (
          <Options
            name="folders"
            options={facets.folders.map((f) => ({ id: f.path, label: f.path, notes: f.notes }))}
            chosen={filters.folder ? [filters.folder] : []}
            onToggle={(id) => onChange({ ...filters, folder: filters.folder === id ? undefined : id })}
          />
        )}
        {kind === "tags" && (
          <Options
            name="tags"
            options={facets.tags.map((t) => ({ id: t.tag, label: `#${t.tag}`, notes: t.notes }))}
            chosen={filters.tags ?? []}
            onToggle={(id) => {
              const now = filters.tags ?? [];
              onChange({ ...filters, tags: now.includes(id) ? now.filter((t) => t !== id) : [...now, id] });
            }}
          />
        )}
        {kind === "dates" && <Dates filters={filters} onChange={onChange} />}
      </div>
    </>
  );
}

const SHOWN = 60;

function Options({
  name,
  options,
  chosen,
  onToggle,
}: {
  name: string;
  options: { id: string; label: string; notes: number }[];
  chosen: string[];
  onToggle: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase().replace(/^#/, "");
  const found = options.filter((o) => o.id.toLowerCase().includes(q));
  if (!options.length) return <p className="picker-empty">There are no {name} in this vault yet.</p>;
  return (
    <>
      {options.length > 8 && (
        <input
          type="search"
          className="field"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Find in ${count(options.length)} ${name}`}
          aria-label={`Find ${name}`}
        />
      )}
      <ul className="picker-list">
        {found.slice(0, SHOWN).map((o) => (
          <li key={o.id}>
            <button type="button" aria-pressed={chosen.includes(o.id)} onClick={() => onToggle(o.id)}>
              <span className="picker-check">{chosen.includes(o.id) && <Icon name="check" size={14} />}</span>
              <span className="picker-label">{o.label}</span>
              <span className="count">{count(o.notes)}</span>
            </button>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="picker-empty">No {name} match “{query}”.</p>}
      {found.length > SHOWN && <p className="picker-empty">Type to narrow down {count(found.length - SHOWN)} more.</p>}
    </>
  );
}

function Dates({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  return (
    <div className="picker-dates">
      <div className="preset-row">
        {datePresets().map((p) => {
          const on = filters.after === p.after && !filters.before;
          return (
            <button
              key={p.label}
              type="button"
              className="pill"
              aria-pressed={on}
              onClick={() => onChange({ ...filters, after: on ? undefined : p.after, before: undefined })}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      <div className="date-row">
        <label>
          From
          <input type="date" className="field" value={filters.after ?? ""} max={filters.before} onChange={(e) => onChange({ ...filters, after: e.target.value })} />
        </label>
        <label>
          To
          <input type="date" className="field" value={filters.before ?? ""} min={filters.after} onChange={(e) => onChange({ ...filters, before: e.target.value })} />
        </label>
      </div>
      <p className="picker-note">Uses the date written in the note or its name. Without one, the day it was last edited.</p>
    </div>
  );
}
