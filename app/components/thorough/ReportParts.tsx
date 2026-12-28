"use client";

import { useState } from "react";
import { fileName, folderOf, plural } from "@/app/lib/format";
import type { Report } from "@/lib/analysis/types";
import { useActions } from "@/lib/use-actions";
import { Empty } from "../ui/controls";
import { Icon } from "../ui/Icon";

const SHOWN = 150;

/** Every quote, by note. */
export function Findings({ report }: { report: Report }) {
  const { openNote } = useActions();
  const [shown, setShown] = useState(SHOWN);
  const withFindings = report.notes.filter((n) => n.findings.length);
  if (!withFindings.length)
    return <Empty title="No quotes yet">{report.state === "done" ? "None of the notes had anything to say about this question." : "They appear here as notes are read."}</Empty>;
  return (
    <div className="findings">
      {withFindings.slice(0, shown).map((n) => (
        <section key={n.path} aria-label={n.path}>
          <h3 className="finding-note" title={n.path}>
            {fileName(n.path)} <span className="lib-meta">{folderOf(n.path)}</span>
          </h3>
          {n.findings.map((f, i) => (
            <button key={i} type="button" className="finding" onClick={() => openNote({ path: f.path, startLine: f.line })}>
              <span className="finding-claim">{f.claim}</span>
              <span className="finding-quote">“{f.quote}”</span>
              <span className="lib-meta">Line {f.line}</span>
            </button>
          ))}
        </section>
      ))}
      {withFindings.length > shown && (
        <button type="button" className="ghost-sm" onClick={() => setShown(withFindings.length)}>
          Show quotes from {plural(withFindings.length - shown, "more note")}
        </button>
      )}
    </div>
  );
}

/** Every note that was read, or couldn't be. */
export function NoteResults({ report }: { report: Report }) {
  const { openNote } = useActions();
  const [shown, setShown] = useState(SHOWN);
  // problems first: they are what needs attention
  const list = [...report.notes].sort((a, b) => Number(b.status === "failed") - Number(a.status === "failed"));
  return (
    <>
      <ul className="plain-list">
        {list.slice(0, shown).map((n) => (
          <li key={n.path}>
            <button type="button" className="list-row" title={n.path} onClick={() => openNote({ path: n.path, startLine: n.findings[0]?.line })}>
              <Icon name={n.status === "failed" ? "warning" : n.status === "read" ? "check" : "clock"} />
              <span className="list-main">{n.path}</span>
              <span className={`list-side ${n.status === "failed" ? "bad" : ""}`}>
                {n.status === "failed" ? (n.error ?? "Couldn’t be read") : n.status === "waiting" ? "Waiting" : n.findings.length ? plural(n.findings.length, "quote") : "Nothing relevant"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {list.length > shown && (
        <button type="button" className="ghost-sm" onClick={() => setShown(list.length)}>
          Show all {list.length}
        </button>
      )}
    </>
  );
}
