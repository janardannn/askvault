"use client";

import { useState } from "react";
import { useVault } from "@/lib/use-vault";

/** Shown above the message box when the notes can't be kept up to date. */
export function EngineNotice({ onAllow, onChangeVault }: { onAllow: () => Promise<boolean>; onChangeVault: () => Promise<void> }) {
  const { status, sync } = useVault();
  const [problem, setProblem] = useState<string | null>(null);
  if (status?.state !== "error") return null;

  async function again() {
    setProblem(null);
    if (await onAllow().catch(() => false)) sync();
    else setProblem("Chrome didn’t allow access to the folder. Try again, or choose the folder again.");
  }
  return (
    <div className="notice notice-bad" role="alert">
      <div className="notice-text">
        <strong>{status.message ?? "Your notes couldn’t be checked for changes."}</strong>
        {status.notes > 0 && <span>You can keep asking. Answers use the notes as they were last read.</span>}
        {problem && <span>{problem}</span>}
      </div>
      <div className="notice-actions">
        <button type="button" className="ghost-sm" onClick={() => onChangeVault().catch((err: Error) => setProblem(err.message))}>
          Choose the folder again
        </button>
        <button type="button" className="primary-sm" onClick={again}>
          Try again
        </button>
      </div>
    </div>
  );
}
