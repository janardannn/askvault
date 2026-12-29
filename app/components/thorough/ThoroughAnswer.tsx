"use client";

import { memo, useEffect, useMemo, useRef } from "react";
import type { UIMessage } from "ai";
import { downloadText, safeName } from "@/app/lib/download";
import { costOf } from "@/app/lib/cost";
import { clock, fullTime, plural } from "@/app/lib/format";
import { numbersIn, sourcesOfReport } from "@/app/lib/sources";
import { withoutCoverage } from "@/lib/analysis/compose";
import type { Report } from "@/lib/analysis/types";
import { labelFor } from "@/lib/catalog";
import type { MessageMeta } from "@/lib/engine/protocol";
import { usePrices } from "@/lib/settings";
import { thoroughIn, type Thorough } from "@/lib/thorough";
import { useActions } from "@/lib/use-actions";
import { useThorough } from "@/lib/use-thorough";
import { useWorkspace } from "@/lib/use-workspace";
import { Markdown } from "../chat/Markdown";
import { LocateContext, useNoteIndex } from "../chat/NoteLinks";
import { ResultLine } from "../settings/parts";
import { CopyButton, Loading } from "../ui/controls";
import { Broken, ErrorBoundary } from "../ui/ErrorBoundary";
import { Icon } from "../ui/Icon";
import { Agree } from "./Agree";
import { PlanCard } from "./PlanCard";
import { Coverage, Progress } from "./RunStatus";
import { useIsHere, useLocate, useNextStep } from "./use-report";

export interface ThoroughTools {
  /** The model a new reading would use. */
  model: string;
  onChange: (id: string, data: Thorough) => void;
  isStarted: (id: string) => Promise<boolean>;
  /** Answers the question the usual way instead. */
  onQuick: (question: UIMessage, answer: UIMessage) => void;
}

/** What a thorough question gets for an answer: first the plan, then how the reading goes, then the report. */
export const ThoroughAnswer = memo(function ThoroughAnswer({
  message,
  question,
  text,
  last,
  busy,
  selected,
  tools,
  onSources,
}: {
  message: UIMessage;
  question?: UIMessage;
  /** The words of the question. */
  text: string;
  /** Nothing was asked after it. */
  last: boolean;
  busy: boolean;
  selected: boolean;
  tools: ThoroughTools;
  onSources: (id: string) => void;
}) {
  const { reports, removeReport, onScreen } = useThorough();
  const data = thoroughIn(message)!;
  const box = useRef<HTMLElement>(null);
  const report = data.report ? reports?.find((r) => r.id === data.report) : undefined;
  const focus = () => box.current?.focus({ preventScroll: true });

  // a report that is ready is only news while its card can't be seen
  useEffect(() => {
    const [id, el] = [data.report, box.current];
    if (!id || !el) return;
    const watch = new IntersectionObserver((seen) => onScreen(id, seen.at(-1)!.isIntersecting), { root: el.closest(".stream"), rootMargin: "-48px 0px" });
    watch.observe(el);
    return () => {
      watch.disconnect();
      onScreen(id, false);
    };
  }, [data.report, onScreen]);
  return (
    <article ref={box} className={`msg-body thorough-answer ${selected ? "selected" : ""}`} aria-label={data.report ? "Report" : "Notes to read"} tabIndex={-1}>
      {!data.report ? (
        <PlanCard
          id={message.id}
          question={text}
          data={data}
          model={tools.model}
          fresh={last}
          vaultId={(message.metadata as MessageMeta | undefined)?.vaultId}
          busy={busy}
          onChange={tools.onChange}
          isStarted={tools.isStarted}
          onGone={focus}
          onQuick={() => question && tools.onQuick(question, message)}
        />
      ) : report ? (
        <ErrorBoundary watch={report} fallback={(error, retry) => <Broken what="report" error={error} onRetry={retry} onDelete={() => removeReport(report.id)} />}>
          <ReportAnswer report={report} selected={selected} onSources={() => onSources(message.id)} onGone={focus} />
        </ErrorBoundary>
      ) : reports ? (
        <p className="plan-say">This report isn’t here. It was deleted.</p>
      ) : (
        <Loading label="Opening the report" />
      )}
    </article>
  );
});

function ReportAnswer({ report, selected, onSources, onGone }: { report: Report; selected: boolean; onSources: () => void; onGone: () => void }) {
  const { analysis } = useWorkspace();
  const { readWide } = useActions();
  const prices = usePrices();
  const idx = useNoteIndex();
  const { busy, asking, result, act, take, agree, decline } = useNextStep(report, onGone);
  const here = useIsHere(report);
  const locate = useLocate(report);
  const sources = useMemo(() => sourcesOfReport(report, idx).length, [report, idx]);
  const numbers = useMemo(() => numbersIn(report.markdown, idx), [report.markdown, idx]);
  const done = report.state === "done";
  const asked = new Date(report.createdAt).toISOString();
  return (
    <>
      {done ? (
        <Coverage report={report} busy={busy} onRetry={here ? () => take("retry") : undefined} />
      ) : (
        <Progress report={report} busy={busy} onPause={() => act(() => analysis.pause(report.id))} onResume={here ? () => take("resume") : undefined} />
      )}
      {asking && <Agree next={asking} model={report.model} onYes={agree} onNo={decline} />}
      {!report.markdown && <ResultLine result={result} />}
      {report.markdown && (
        <LocateContext.Provider value={locate}>
          {!done && <p className="side-note">This is the last finished version. It is replaced when the new one is ready.</p>}
          <Markdown className="report-text" numbers={numbers}>{done ? withoutCoverage(report) : report.markdown}</Markdown>
        </LocateContext.Provider>
      )}
      {here === false && <p className="side-note">This report is about another vault, {report.vaultLabel}. Open that vault to follow its links or run it again.</p>}
      {report.markdown && <ResultLine result={result} /> /* next to the button, since a report is long */}
      {(sources > 0 || report.markdown) && (
        <footer className="msg-foot">
          {sources > 0 && (
            <button type="button" className="foot-btn sources-btn" aria-pressed={selected} onClick={onSources}>
              <Icon name="stack" size={14} />
              {plural(sources, "source")}
            </button>
          )}
          {report.markdown && (
            <>
              <button id={`wide-${report.id}`} type="button" className="foot-btn wide-btn" title="Over the whole window, with every quote and note" onClick={() => readWide(report.id)}>
                <Icon name="wide" size={14} />
                Read wide
              </button>
              <CopyButton text={analysis.exportMarkdown(report)} className="foot-btn" />
              <button type="button" className="foot-btn" title="Save as a Markdown file" onClick={() => downloadText(`${safeName(report.title)}.md`, analysis.exportMarkdown(report), "text/markdown")}>
                Export
              </button>
            </>
          )}
          {done && here && (
            <button type="button" className="foot-btn" disabled={busy} title={`Reads only the notes that have changed since. You see what it ${prices ? "costs" : "reads"} first.`} onClick={() => take("rerun")}>
              Run again
            </button>
          )}
          <span className="foot-meta">
            <span title={report.model}>{labelFor(report.model)}</span>
            {done && prices && <span>{costOf(report)}</span>}
            {done && (
              <time className="msg-time" dateTime={asked} title={fullTime(asked)}>
                {clock(asked)}
              </time>
            )}
          </span>
        </footer>
      )}
    </>
  );
}
