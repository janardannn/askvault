"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { NextRun, NextStep, Report } from "@/lib/analysis/types";
import { useWorkspace } from "@/lib/use-workspace";
import type { Result } from "../settings/parts";

/** Null while that is being worked out, which takes a look at the notes when the report has another vault's id. */
export function useIsHere(report: Report): boolean | null {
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

/** Continue, try again and run again. Anything that wasn't agreed to yet is shown first. `onGone` runs when the button that was pressed has gone. */
export function useNextStep({ id, state }: Report, onGone: () => void) {
  const { analysis, engine } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<NextRun | null>(null);
  const [result, setResult] = useState<Result>(null);
  const opener = useRef<HTMLElement | null>(null);
  // back to the button that asked, once it can be pressed again
  useEffect(() => {
    if (!asking) opener.current?.focus();
  }, [asking]);

  const pressed = useRef(false);
  useEffect(() => {
    if (pressed.current && document.activeElement === document.body) onGone();
    pressed.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each state has its own button
  }, [state]);

  async function act(work: () => Promise<unknown>) {
    pressed.current = true;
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

/** Where a note named in the report opens: at its first quote. */
export function useLocate({ notes }: Report) {
  return useMemo(() => {
    const lines = new Map<string, number>();
    for (const n of notes) for (const f of n.findings) if (!lines.has(f.path)) lines.set(f.path, f.line);
    return (path: string) => (lines.has(path) ? { startLine: lines.get(path) } : undefined);
  }, [notes]);
}
