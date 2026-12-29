"use client";

import { useState } from "react";
import { costRows } from "@/app/lib/cost";
import { count, finely } from "@/app/lib/format";
import type { QuestionMeta } from "@/lib/attach/types";
import type { MessageMeta } from "@/lib/engine/protocol";
import { fmtTokens } from "@/lib/usage";
import { Dialog } from "../ui/Dialog";

type Usage = MessageMeta["usage"];
const priceOf = (cost: number | null) => (cost === null ? "not known" : cost === 0 ? "free" : finely(cost));

interface Props {
  usage: Usage;
  estimate?: QuestionMeta["estimate"];
  lost?: QuestionMeta["lost"];
  /** An answer is there, or on its way. */
  answered: boolean;
}

/** "Sent 2.9k tokens, $0.0012", under a question. An estimate until the model has read it. */
export function QuestionCost({ usage, estimate, lost, answered }: Props) {
  if (usage?.sent) {
    const { tokens, cost } = usage.sent;
    return (
      <CostButton usage={usage} lost={lost} title={`Sending this took ${count(tokens)} tokens. Shows everything it cost, with the answer`}>
        Sent {fmtTokens(tokens)} tokens{cost === null ? "" : `, ${priceOf(cost)}`}
      </CostButton>
    );
  }
  if (!answered)
    return lost ? (
      <CostButton usage={undefined} lost={lost} title="Shows what was spent">
        {finely(lost.cost)}, without an answer
      </CostButton>
    ) : null;
  if (!estimate || usage) return null;
  return (
    <span className="question-cost" title="An estimate. The real number comes with the answer, once the model has read all of this">
      About {fmtTokens(estimate.tokens)} tokens{estimate.cost === null ? "" : `, ${priceOf(estimate.cost)}`}
    </span>
  );
}

/** A price that opens what it is made of. */
export function CostButton({ usage, lost, title, className = "question-cost", children }: { usage: Usage; lost?: QuestionMeta["lost"]; title: string; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} title={title} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && <CostDialog usage={usage} lost={lost} onClose={() => setOpen(false)} />}
    </>
  );
}

function CostDialog({ usage, lost, onClose }: { usage: Usage; lost?: QuestionMeta["lost"]; onClose: () => void }) {
  const rows = costRows(usage, lost);
  const known = usage ? usage.cost : 0;
  const total = known === null ? null : known + (lost?.cost ?? 0);
  const cached = usage?.cost ? Math.min(usage.cached ?? 0, usage.input) : 0;
  return (
    <Dialog label="What this question cost" className="preview-dialog" onClose={onClose}>
      <header>
        <h2>What this question cost</h2>
        <p>Counted by OpenRouter, once the answer was written.</p>
      </header>
      <div className="preview-all">
        <table className="preview-sum">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Tokens</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>{row.tokens === null ? "" : count(row.tokens)}</td>
                <td>{priceOf(row.cost)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">All of it</th>
              <td>{count((usage ? usage.input + usage.output : 0) + (lost?.tokens ?? 0))}</td>
              <td>{priceOf(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <footer>
        <p>What goes along with a question is the chat so far, what you linked, and what askvault tells the model.</p>
        {cached > 0 && <p>{count(cached)} of the tokens that were sent were still held by the company, and cost less.</p>}
        {total ? <p>The total is what you were charged. How it splits into sending and writing is worked out from the model’s prices when OpenRouter doesn’t say.</p> : null}
      </footer>
    </Dialog>
  );
}
