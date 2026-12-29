"use client";

import { filterChips } from "@/app/lib/filters";
import { plural } from "@/app/lib/format";
import type { Suggestion as Suggested } from "@/lib/chat-tools";
import { usePrices } from "@/lib/settings";
import { Icon } from "../ui/Icon";

/** The assistant's own offer to read everything relevant. Nothing is read or paid for from here. */
export function Suggestion({ suggested, onChoose }: { suggested: Suggested; onChoose: (s: Suggested) => void }) {
  const prices = usePrices();
  const where = filterChips(suggested.filters).map((c) => c.label).join(", ");
  return (
    <section className="ask-card tone-report" aria-label="Read all relevant notes">
      <span className="tile">
        <Icon name="books" size={20} />
      </span>
      <div className="ask-card-text">
        <strong>Read all of it?</strong>
        <p>{suggested.why}</p>
        <p className="ask-card-where">
          “{suggested.question}”, from {where ? `the relevant ones of ${plural(suggested.notes, "note")} in ${where}` : `the relevant ones of all ${plural(suggested.notes, "note")}`}
        </p>
        <button type="button" className="primary-sm" onClick={() => onChoose(suggested)}>
          {prices ? "Choose notes and see the cost" : "Choose the notes"}
        </button>
      </div>
    </section>
  );
}
