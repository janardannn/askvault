"use client";

import { count, money, plural, roughly } from "@/app/lib/format";
import type { Report } from "@/lib/analysis/types";
import { labelFor } from "@/lib/catalog";
import { usePrices } from "@/lib/settings";
import { Icon } from "../ui/Icon";
import { readCount } from "./ReportState";
import { Unsure } from "./Unsure";

/** How a run is going, and what can be done about it. */
export function Progress({ report, busy, onPause, onResume }: { report: Report; busy: boolean; onPause: () => void; onResume?: () => void }) {
  const { state, cost, estimatedCost } = report;
  const prices = usePrices();
  const total = report.notes.length;
  const done = readCount(report);
  const failed = report.notes.filter((n) => n.status === "failed").length;
  const findings = report.notes.reduce((n, x) => n + x.findings.length, 0);
  const writing = state === "running" && done === total;
  const title = {
    running: writing ? "Writing the report" : `Reading with ${labelFor(report.model)}`,
    paused: "Paused",
    "over-budget": "Stopped, because it is costing more than expected",
    failed: "The run stopped",
    done: "Done",
  }[state];

  return (
    <section className={`run run-${state}`} aria-label="Progress">
      <div className="run-head">
        <h3>{title}</h3>
        {state === "running" ? (
          <button type="button" className="ghost-sm" onClick={onPause}>
            <Icon name="pause" size={14} />
            Pause
          </button>
        ) : (
          onResume && (
            <button type="button" className="primary-sm" disabled={busy} onClick={onResume}>
              {state === "over-budget" ? "Continue anyway" : state === "failed" ? "Try again" : "Continue"}
            </button>
          )
        )}
      </div>
      {state === "over-budget" && (
        <p>
          {estimatedCost === null
            ? `It has used over 25% more tokens than expected${prices ? ", and the price of this model isn’t known" : ""}.`
            : !prices
              ? "It has gone over 25% past what was expected."
              : `The estimate was ${money(estimatedCost)}, and it has cost ${cost < 0.01 ? "over 25% more" : `${money(cost)} so far, which is over 25% more`}.`}{" "}
          Everything read up to now is saved. If you continue, it {total > done ? `reads the other ${plural(total - done, "note")} and writes` : "writes"} the report, with a new limit for
          what is left.
        </p>
      )}
      {state === "paused" && <p>{report.error ?? "Everything read so far is saved. Continue whenever you like."}</p>}
      {state === "failed" && <p>{report.error ?? "Something went wrong. Everything read so far is saved."}</p>}
      <div className="bar" role="progressbar" aria-label="Notes read" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <dl className="run-facts">
        <div>
          <dt>Notes read</dt>
          <dd>
            {count(done - failed)} of {count(total)}
          </dd>
        </div>
        <div>
          <dt>Quotes found</dt>
          <dd>{count(findings)}</dd>
        </div>
        {prices && (
          <div>
            <dt>Cost so far</dt>
            <dd>
              {money(cost)}
              {!!estimatedCost && roughly(estimatedCost) !== money(cost) && <small> of {roughly(estimatedCost)}</small>}
            </dd>
          </div>
        )}
        {failed > 0 && (
          <div>
            <dt>Couldn’t be read</dt>
            <dd>{count(failed)}</dd>
          </div>
        )}
      </dl>
      <Failed notes={report.notes} />
      <Unsure of={report} />
      {state === "running" && <p className="side-note">You can ask other things meanwhile, or open another chat. Closing the tab pauses the reading.</p>}
    </section>
  );
}

/** Which notes couldn't be read, and why. */
function Failed({ notes }: { notes: Report["notes"] }) {
  const failed = notes.filter((n) => n.status === "failed");
  if (!failed.length) return null;
  return (
    <details className="failed-notes">
      <summary>Which {failed.length === 1 ? "note" : "notes"} couldn’t be read</summary>
      <ul>
        {failed.map((n) => (
          <li key={n.path}>
            {n.path}
            {n.error && <span className="muted">: {n.error}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What a finished report covers, and what it doesn't. */
export function Coverage({ report, busy, onRetry }: { report: Report; busy: boolean; onRetry?: () => void }) {
  const failed = report.notes.filter((n) => n.status === "failed");
  const { droppedQuotes } = report;
  const partial = failed.length > 0 || !!report.unsure?.length || !!report.unchecked || !!report.leftOut;
  return (
    <section className={`coverage ${partial ? "partial" : ""}`} aria-label="Coverage">
      <p>
        <Icon name={partial ? "warning" : "check"} size={16} />
        <span>
          <strong>
            Read {count(report.notes.length - failed.length)} of {plural(report.notes.length, "note")}.
          </strong>{" "}
          {failed.length > 0 && `${count(failed.length)} couldn’t be read, so this report may be missing something.`}
        </span>
        {failed.length > 0 && onRetry && (
          <button type="button" className="ghost-sm" disabled={busy} onClick={onRetry}>
            Read {failed.length === 1 ? "it" : "them"} again
          </button>
        )}
      </p>
      <Failed notes={report.notes} />
      <Unsure of={report} />
      {droppedQuotes > 0 && (
        <p className="side-note">
          {plural(droppedQuotes, "quote")} from the model {droppedQuotes === 1 ? "was" : "were"} left out, because {droppedQuotes === 1 ? "it doesn’t" : "they don’t"} appear word for
          word in the note.
        </p>
      )}
    </section>
  );
}
