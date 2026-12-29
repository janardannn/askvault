"use client";

import { useEffect, useState } from "react";
import { cleanFilters, filterChips } from "@/app/lib/filters";
import { count, plural } from "@/app/lib/format";
import type { Filters } from "@/lib/engine/protocol";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Popover";
import { FilterPicker } from "./FilterBar";

/** Says where the model looks for the next answer, and lets people limit it. */
export function ScopeButton({ filters, onlyLinked, onChange }: { filters: Filters; onlyLinked: boolean; onChange: (f: Filters) => void }) {
  const all = useVault().notes?.length ?? null;
  const limited = filterChips(filters).length > 0;
  const found = useCount(filters, limited);
  const notes = limited ? found : all;
  const text = onlyLinked ? "Only what you linked" : notes === null ? (limited ? "Some notes" : "All notes") : limited ? plural(notes, "note") : `All ${count(notes)} notes`;
  return (
    <Popover
      label="Where to look"
      className="filter-picker"
      buttonClass={`tool-btn scope-btn ${limited || onlyLinked ? "on" : ""}`}
      button={
        <>
          <Icon name="stack" size={15} />
          <span>
            <span className="visually-hidden">Looks in: </span>
            {text}
          </span>
          <Icon name="down" size={11} />
        </>
      }
    >
      {(close) => (
        <>
          <p className="scope-say">
            {onlyLinked
              ? "Right now the answer may only use what you linked. Untick that above to look in your notes too."
              : limited
                ? `The model may look in ${notes === null ? "these notes" : plural(notes, "note")}.`
                : "The model may look in all your notes, except folders you left out. Limit it here."}
            {limited && (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  onChange({});
                  close();
                }}
              >
                Look in all notes
              </button>
            )}
          </p>
          <FilterPicker filters={filters} onChange={(f) => onChange(cleanFilters(f))} />
        </>
      )}
    </Popover>
  );
}

/** How many notes the limits leave. Null until that is known. */
function useCount(filters: Filters, limited: boolean): number | null {
  const { engine } = useWorkspace();
  const { notes } = useVault(); // changes with the folder
  const [found, setFound] = useState<{ key: string; total: number } | null>(null);
  const key = JSON.stringify(filters);
  useEffect(() => {
    if (!limited) return;
    let live = true;
    engine.listNotes({ ...JSON.parse(key), limit: 1 }).then(
      ({ total }) => live && setFound({ key, total }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [engine, notes, key, limited]);
  return found?.key === key ? found.total : null;
}
