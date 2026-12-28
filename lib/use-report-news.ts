"use client";

import { useEffect, useRef, useState } from "react";
import type { Report } from "./analysis/types";
import { announce } from "./use-announce";

/** How a reading ended, in a sentence. Null while it goes on, and when the person paused it. */
export function outcomeOf({ state, title, error }: Report): string | null {
  if (state === "done") return `The report “${title}” is ready`;
  if (state === "over-budget") return `“${title}” stopped, because it is costing more than expected`;
  if (state === "failed" || (state === "paused" && error)) return `“${title}” stopped before it was finished`;
  return null;
}

/** Says when a report is ready or stops, and holds on to it until it was on screen. The oldest comes first. */
export function useReportNews(reports: Report[] | null, onScreen: string[]): { report: Report; dismiss: () => void } | null {
  const states = useRef(new Map<string, Report["state"]>());
  const [news, setNews] = useState<string[]>([]);
  useEffect(() => {
    for (const r of reports ?? []) {
      const was = states.current.get(r.id);
      states.current.set(r.id, r.state);
      const outcome = was === "running" && outcomeOf(r);
      if (!outcome) continue;
      announce(outcome);
      setNews((all) => [...all.filter((id) => id !== r.id), r.id]);
    }
  }, [reports]);
  const waiting = news.filter((id) => !onScreen.includes(id));
  useEffect(() => {
    if (waiting.length < news.length) setNews(waiting);
  });
  const report = waiting.map((id) => reports?.find((r) => r.id === id)).find((r) => r && outcomeOf(r));
  return report ? { report, dismiss: () => setNews((all) => all.filter((id) => id !== report.id)) } : null;
}
