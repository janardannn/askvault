"use client";

import type { Report } from "@/lib/analysis/types";
import { useActions } from "@/lib/use-actions";
import { outcomeOf } from "@/lib/use-report-news";

/** Shown when a reading that was left to itself is done or has stopped, and its card isn't on screen. */
export function ReportNotice({ report, here, onDismiss }: { report: Report; /** In the chat in front, out of sight. */ here: boolean; onDismiss: () => void }) {
  const { openReport } = useActions();
  const ready = report.state === "done";
  return (
    <div className="notice" role="note">
      <div className="notice-text">
        <strong>{outcomeOf(report)}</strong>
        <span>{ready ? (here ? "It is in this chat." : "It is in the chat where you asked for it.") : (report.error ?? "Everything read so far is saved.")}</span>
      </div>
      <div className="notice-actions">
        <button type="button" className="ghost-sm" onClick={onDismiss}>
          Later
        </button>
        <button
          type="button"
          className="primary-sm"
          onClick={() => {
            onDismiss();
            openReport(report.id);
          }}
        >
          {ready ? "Open the report" : here ? "Show it" : "Open that chat"}
        </button>
      </div>
    </div>
  );
}
