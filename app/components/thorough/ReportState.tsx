import type { Report } from "@/lib/analysis/types";
import { count } from "@/app/lib/format";

export const readCount = (r: Report) => r.notes.filter((n) => n.status !== "waiting").length;

/** One or two words on how far a report is. */
export function ReportState({ report }: { report: Report }) {
  const missed = report.notes.filter((n) => n.status === "failed").length + (report.unsure?.length ?? 0);
  const [text, tone] =
    report.state === "running" ? [`${count(readCount(report))} of ${count(report.notes.length)}`, "busy"]
    : report.state === "paused" ? ["Paused", "warn"]
    : report.state === "over-budget" ? ["Over estimate", "warn"]
    : report.state === "failed" ? ["Stopped", "bad"]
    : missed ? [`${count(missed)} missed`, "warn"]
    : ["Done", "ok"];
  return <span className={`state state-${tone}`}>{text}</span>;
}

/** Reports from another device carry another id for the same vault, so there the name has to do. */
export const isAbout = (r: Report, vaultId: string, label: string) => r.vaultId === vaultId || r.vaultLabel === label;
