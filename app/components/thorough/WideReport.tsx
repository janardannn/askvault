"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { numbersIn } from "@/app/lib/sources";
import { costOf } from "@/app/lib/cost";
import { plural } from "@/app/lib/format";
import type { Report } from "@/lib/analysis/types";
import { usePrices } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { Markdown } from "../chat/Markdown";
import { LocateContext, useNoteIndex } from "../chat/NoteLinks";
import { Icon } from "../ui/Icon";
import { Tabs } from "../ui/Tabs";
import { Findings, NoteResults } from "./ReportParts";
import { useLocate } from "./use-report";

type Tab = "report" | "quotes" | "notes";

/** A long report over the whole window. The message box stays under it, and one click brings the chat back. */
export function WideReport({ report, calm }: { report: Report; /** It was open already, so the caret isn't taken from anywhere. */ calm: boolean }) {
  const { readWide } = useActions();
  const prices = usePrices();
  const [tab, setTab] = useState<Tab>("report");
  const locate = useLocate(report);
  const idx = useNoteIndex();
  const numbers = useMemo(() => numbersIn(report.markdown, idx), [report.markdown, idx]);
  const quotes = report.notes.reduce((n, x) => n + x.findings.length, 0);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!calm) back.current?.focus();
    return () => {
      // after the chat is back, to the button that was pressed. Unless the person is somewhere else, such as in the message box
      requestAnimationFrame(() => document.activeElement === document.body && document.getElementById(`wide-${report.id}`)?.focus({ preventScroll: true }));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it appears
  }, [report.id]);

  return (
    <div className="stream wide" role="region" aria-label={`Report: ${report.title}`}>
      <div className="column">
        <div className="wide-head">
          <button ref={back} type="button" className="ghost-sm" onClick={() => readWide(null)}>
            <Icon name="left" size={14} />
            Back to the chat
          </button>
          <span className="lib-meta">{[plural(report.notes.length, "note"), plural(quotes, "quote"), ...(prices ? [costOf(report)] : [])].join(", ")}</span>
        </div>
        <h2>{report.title}</h2>
        {report.question !== report.title && (
          <p className="wide-question" title={report.question}>
            {report.question}
          </p>
        )}
        <Tabs
          label="Report parts"
          controls="report-body"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "report", label: "Report" },
            { id: "quotes", label: "Quotes", count: quotes },
            { id: "notes", label: "Notes", count: report.notes.length },
          ]}
        />
        <div id="report-body" role="tabpanel" aria-label={tab}>
          <LocateContext.Provider value={locate}>
            {tab === "report" && <Markdown className="report-text" numbers={numbers}>{report.markdown}</Markdown>}
            {tab === "quotes" && <Findings report={report} />}
            {tab === "notes" && <NoteResults report={report} />}
          </LocateContext.Provider>
        </div>
      </div>
    </div>
  );
}
