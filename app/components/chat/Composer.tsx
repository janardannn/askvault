"use client";

import { useEffect, useRef, useState } from "react";
import { hasFilters } from "@/app/lib/filters";
import type { Filters } from "@/lib/engine/protocol";
import type { Mode } from "@/lib/use-actions";
import { Icon } from "../ui/Icon";
import { Segmented } from "../ui/controls";
import { FilterButton, FilterChips } from "./FilterBar";

export type ScopeKind = "relevant" | "filters";

/** Text put in the box from elsewhere. A new `key` replaces what is there. */
export interface Draft {
  key: number;
  text: string;
}

export function Composer({
  mode,
  onMode,
  filters,
  onFilters,
  busy,
  draft,
  onSend,
  onReview,
  onStop,
}: {
  mode: Mode;
  onMode: (m: Mode) => void;
  filters: Filters;
  onFilters: (f: Filters) => void;
  busy: boolean;
  draft: Draft | null;
  onSend: (text: string) => void;
  onReview: (text: string, scope: ScopeKind) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState("");
  const [scope, setScope] = useState<ScopeKind>("relevant");
  const box = useRef<HTMLTextAreaElement>(null);
  const thorough = mode === "thorough";

  useEffect(() => {
    if (!draft) return;
    setText(draft.text);
    const el = box.current;
    el?.focus();
    requestAnimationFrame(() => el?.setSelectionRange(el.value.length, el.value.length));
  }, [draft]);

  function submit() {
    const value = text.trim();
    if (!value || (busy && !thorough)) return;
    if (thorough) return onReview(value, scope); // the text stays, in case they come back
    onSend(value);
    setText("");
  }

  return (
    <form
      className={`composer ${thorough ? "thorough" : ""}`}
      aria-label={thorough ? "New analysis" : "Message"}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <FilterChips filters={filters} onChange={onFilters} />
      <textarea
        ref={box}
        value={text}
        rows={1}
        autoFocus
        aria-label={thorough ? "What do you want to find out?" : "Ask your notes"}
        placeholder={thorough ? "What should every note be read for?" : "Ask your notes anything"}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          submit();
        }}
      />
      {thorough && (
        <div className="composer-scope">
          <Segmented
            label="Notes to read"
            value={scope}
            onChange={setScope}
            options={[
              { id: "relevant", label: "Notes that look relevant", hint: "Every note the search finds for your question" },
              { id: "filters", label: hasFilters(filters) ? "All notes in the filter" : "All notes", hint: "Every note, limited only by the filters above" },
            ]}
          />
          <span className="composer-note">You’ll see the notes and the cost before anything is sent.</span>
        </div>
      )}
      <div className="composer-bar">
        <Segmented
          label="How to answer"
          value={mode}
          onChange={onMode}
          options={[
            { id: "ask", label: "Ask", hint: "A quick answer from the best matching sections" },
            { id: "thorough", label: "Thorough", hint: "Reads every chosen note in full and writes a report" },
          ]}
        />
        <FilterButton filters={filters} onChange={onFilters} />
        <span className="composer-hint" aria-hidden>
          Shift + Enter for a new line
        </span>
        {busy && (
          <button type="button" className="send" onClick={onStop} aria-label="Stop the answer" title="Stop the answer">
            <Icon name="stop" size={18} />
          </button>
        )}
        {thorough ? (
          <button type="submit" className="primary-sm send-wide" disabled={!text.trim()}>
            Review notes
          </button>
        ) : (
          !busy && (
            <button type="submit" className="send" disabled={!text.trim()} aria-label="Send" title="Send">
              <Icon name="send" size={18} />
            </button>
          )
        )}
      </div>
    </form>
  );
}
