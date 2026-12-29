"use client";

import { useEffect, useRef } from "react";
import { useModelOrigin } from "@/app/lib/companies";
import { count, plural, price } from "@/app/lib/format";
import type { NextRun, NextStep } from "@/lib/analysis/types";
import { labelFor } from "@/lib/catalog";
import { usePrices } from "@/lib/settings";
import { Icon } from "../ui/Icon";

const TITLE: Record<NextStep, string> = {
  resume: "Go on with this report?",
  retry: "Read the missed notes again?",
  rerun: "Run this report again?",
};

/** What a next step would read and cost. Nothing is sent before the yes. */
export function Agree({ next, model, onYes, onNo }: { next: NextRun; model: string; onYes: () => void; onNo: () => void }) {
  const origin = useModelOrigin(next.model);
  const prices = usePrices();
  const box = useRef<HTMLElement>(null);
  // not the yes button, which would be one stray Enter away from sending
  useEffect(() => box.current?.focus(), []);
  const notes = plural(next.notes, "note");
  return (
    <section ref={box} className="agree" tabIndex={-1} aria-labelledby="agree-title">
      <h3 id="agree-title">{TITLE[next.step]}</h3>
      {next.modelChanged && (
        <p className="agree-changed">
          <Icon name="warning" size={15} />
          {labelFor(model)} can’t be used any more, so another model takes over.
        </p>
      )}
      <p>
        <strong>
          {next.notes ? `It reads ${notes} in full` : "It only writes the report, from the quotes it already has"}, about {count(next.tokens)} tokens{prices && `, ${price(next.estimatedCost)}`}.
        </strong>
      </p>
      <p>
        {next.notes ? "The notes go to" : "The quotes go to"} {origin}
        {next.step === "rerun" && " Notes that haven’t changed since aren’t read again."} The run stops and asks if it goes 25% over.
      </p>
      <div className="agree-actions">
        <button type="button" className="ghost-sm" onClick={onNo}>
          Not now
        </button>
        <button type="button" className="primary-sm" onClick={onYes}>
          {next.notes ? `Yes, read ${notes}` : "Yes, write the report"}
        </button>
      </div>
    </section>
  );
}
