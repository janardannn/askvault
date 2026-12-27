"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { downloadText, safeName } from "@/app/lib/download";
import { fileName, folderOf, money, plural, shortDate } from "@/app/lib/format";
import type { NextRun, NextStep, Report } from "@/lib/analysis/types";
import { labelFor } from "@/lib/catalog";
import { useActions } from "@/lib/use-actions";
import type { Library } from "@/lib/use-library";
import { useWorkspace } from "@/lib/use-workspace";
import { Markdown } from "../chat/Markdown";
import { LocateContext } from "../chat/NoteLinks";
import { useAdd } from "../shell/use-add";
import { ResultLine, type Result } from "../settings/parts";
import { ConfirmButton, CopyButton, Empty } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { Tabs } from "../ui/Tabs";
import { Agree } from "./Agree";
import { Coverage, Progress } from "./RunStatus";

type Tab = "report" | "findings" | "notes";

/** Null while that is being worked out, which takes a look at the notes when the report has another vault's id. */
function useIsHere(report: Report): boolean | null {
  const { analysis, vaultId } = useWorkspace();
  const [found, setFound] = useState<{ id: string; here: boolean } | null>(null);
  const known = report.vaultId === vaultId;
  const latest = useRef(report);
  latest.current = report;
  useEffect(() => {
    if (known) return;
    let live = true;
    void analysis.isHere(latest.current).then((here) => live && setFound({ id: report.id, here }));
    return () => {
      live = false;
    };
  }, [analysis, known, report.id]);
  return known || (found?.id === report.id ? found.here : null);
}

export function ReportView({ report, library }: { report: Report; library: Library }) {
  const workspace = useWorkspace();
  const { busy, asking, result, act, take, agree, decline } = useNextStep(report.id);
  const { newAnalysis } = useActions();
  const add = useAdd();
  const [chosen, setChosen] = useState<Tab | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const tab = chosen ?? (report.markdown ? "report" : "findings");
  const here = useIsHere(report);
  const findings = report.notes.reduce((n, x) => n + x.findings.length, 0);
  const locate = useMemo(() => {
    const lines = new Map<string, number>();
    for (const n of report.notes) for (const f of n.findings) if (!lines.has(f.path)) lines.set(f.path, f.line);
    return (path: string) => (lines.has(path) ? { startLine: lines.get(path) } : undefined);
  }, [report.notes]);

  function rename() {
    const title = naming?.trim();
    setNaming(null);
    if (title && title !== report.title) void library.renameReport(report.id, title);
  }

  return (
    <div className="view report" role="region" aria-label={`Report: ${report.title}`}>
      <div className="stream">
        <div className="column">
          <header className="report-head">
            {naming === null ? (
              <h2>{report.title}</h2>
            ) : (
              <input
                className="field report-name"
                autoFocus
                value={naming}
                aria-label="Report name"
                onChange={(e) => setNaming(e.target.value)}
                onBlur={rename}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") rename();
                  if (e.key !== "Escape") return;
                  e.stopPropagation();
                  setNaming(null);
                }}
              />
            )}
            {report.question !== report.title && <p className="report-question">{report.question}</p>}
            <p className="report-facts">
              {shortDate(report.createdAt)}, {labelFor(report.model)}, {report.cost ? `cost ${money(report.cost)}` : report.state === "done" ? "free" : "no cost so far"}
            </p>
            <div className="report-actions">
              {report.markdown && (
                <button type="button" className="primary-sm" onClick={() => add({ kind: "report", id: report.id, title: report.title }, report.title)}>
                  <Icon name="chat" size={14} />
                  Ask about this report
                </button>
              )}
              {report.markdown && (
                <button
                  type="button"
                  className="ghost-sm"
                  onClick={() => downloadText(`${safeName(report.title)}.md`, workspace.analysis.exportMarkdown(report), "text/markdown")}
                >
                  <Icon name="download" size={14} />
                  Export as Markdown
                </button>
              )}
              {report.markdown && <CopyButton text={workspace.analysis.exportMarkdown(report)} label="Copy text" />}
              {report.state === "done" && here && (
                <button type="button" className="ghost-sm" disabled={busy} onClick={() => take("rerun")}>
                  <Icon name="retry" size={14} />
                  Run again
                </button>
              )}
              <button type="button" className="ghost-sm" onClick={() => setNaming(report.title)}>
                <Icon name="pencil" size={14} />
                Rename
              </button>
              <ConfirmButton
                confirm="Delete this report?"
                onConfirm={() => {
                  void library.removeReport(report.id);
                  newAnalysis();
                }}
              >
                <Icon name="trash" size={14} />
                Delete
              </ConfirmButton>
            </div>
            {report.state === "done" && here && <p className="side-note">Running it again only reads notes that have changed since. You see what it costs first.</p>}
            {here === false && <p className="side-note">This report is about another vault, {report.vaultLabel}. Open that vault to follow its links or run it again.</p>}
          </header>

          <ResultLine result={result} />
          {asking && <Agree next={asking} model={report.model} onYes={agree} onNo={decline} />}
          {report.state === "done" ? (
            <Coverage report={report} busy={busy} onRetry={here ? () => take("retry") : undefined} />
          ) : (
            <Progress
              report={report}
              busy={busy}
              onPause={() => act(() => workspace.analysis.pause(report.id))}
              onResume={here ? () => take("resume") : undefined}
            />
          )}

          <Tabs
            label="Report parts"
            controls="report-body"
            value={tab}
            onChange={setChosen}
            tabs={[
              { id: "report", label: "Report" },
              { id: "findings", label: "Quotes", count: findings },
              { id: "notes", label: "Notes", count: report.notes.length },
            ]}
          />
          <div id="report-body" role="tabpanel" aria-label={tab}>
            <LocateContext.Provider value={locate}>
              {tab === "report" &&
                (report.markdown ? (
                  <>
                    {report.state !== "done" && <p className="side-note">This is the last finished version. It is replaced when the new one is ready.</p>}
                    <Markdown className="report-text">{report.markdown}</Markdown>
                  </>
                ) : (
                  <Empty title="Not written yet">The report is written once every note has been read.</Empty>
                ))}
              {tab === "findings" && <Findings report={report} />}
              {tab === "notes" && <NoteResults report={report} />}
            </LocateContext.Provider>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Continue, try again and run again. Anything that wasn't agreed to yet is shown first. */
function useNextStep(id: string) {
  const { analysis, engine } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<NextRun | null>(null);
  const [result, setResult] = useState<Result>(null);
  const opener = useRef<HTMLElement | null>(null);
  // back to the button that asked, once it can be pressed again
  useEffect(() => {
    if (!asking) opener.current?.focus();
  }, [asking]);

  async function act(work: () => Promise<unknown>) {
    setResult(null);
    try {
      await work();
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : "That didn’t work. Try again." });
    }
  }
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    await act(work);
    setBusy(false);
  }
  const take = (step: NextStep) => {
    opener.current = document.activeElement as HTMLElement | null;
    setAsking(null);
    return run(async () => {
      // notes edited a moment ago count too; without the folder, the preview says what is wrong
      if (step === "rerun") await engine.sync().catch(() => {});
      const next = await analysis.preview(id, step);
      if (next.needsYes) return setAsking(next);
      await analysis.proceed(id, next);
      if (step === "rerun" && !next.notes && !next.tokens) setResult({ ok: true, text: "None of its notes have changed, so there was nothing to read again." });
    });
  };
  // whatever comes of it, this offer is used up: the next one is worked out afresh
  const agree = () => {
    const agreed = asking!;
    setAsking(null);
    return run(() => analysis.proceed(id, agreed));
  };
  const decline = () => setAsking(null);
  return { busy: busy || !!asking, asking, result, act, take, agree, decline };
}

const SHOWN = 150;

function Findings({ report }: { report: Report }) {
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

function NoteResults({ report }: { report: Report }) {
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
