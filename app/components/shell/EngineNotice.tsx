"use client";

import { useState } from "react";
import { useActions } from "@/lib/use-actions";
import { useVault } from "@/lib/use-vault";

/** Shown above the message box when the notes can't be kept up to date. */
export function EngineNotice({ onAllow }: { onAllow: () => Promise<boolean> }) {
  const { status, sync } = useVault();
  const { openSettings, openNotes } = useActions();
  const [refused, setRefused] = useState<string | null>(null);
  if (status?.state !== "error") return null;
  const problem = status.problem ?? "other";
  // the first sentence says what happened, the others what it means
  const [, what, rest] = /^(.+?\.)\s+(.+)$/.exec(status.message ?? "") ?? [null, status.message ?? "Your notes couldn’t be checked for changes.", null];
  const also =
    problem === "network" ? "Answers need a connection too."
    : problem !== "folder" ? null
    : status.notes ? "Search still finds your notes as they were last read, but none can be opened until the folder is back."
    : "Questions can’t be answered from your notes until askvault can read them.";

  async function again() {
    setRefused(null);
    if (problem !== "folder" || (await onAllow().catch(() => false))) sync();
    else setRefused("The browser didn’t allow access to the folder. Try again, or choose the folder again.");
  }
  return (
    <div className="notice notice-bad" role="alert">
      <div className="notice-text">
        <strong>{what}</strong>
        {(rest || also) && (
          <span>
            {rest} {also}
          </span>
        )}
        {refused && <span>{refused}</span>}
      </div>
      <div className="notice-actions">
        {problem === "folder" && (
          <button type="button" className="ghost-sm" onClick={openNotes}>
            Choose the folder again
          </button>
        )}
        {problem === "credit" && (
          <a className="ghost-sm" href="https://openrouter.ai/credits" target="_blank" rel="noopener noreferrer">
            Add credit
          </a>
        )}
        {problem === "provider" && (
          <button type="button" className="ghost-sm" onClick={() => openSettings("search")}>
            Open search settings
          </button>
        )}
        {(problem === "key" || problem === "credit") && (
          <button type="button" className={problem === "key" ? "primary-sm" : "ghost-sm"} onClick={() => openSettings("key")}>
            Open key settings
          </button>
        )}
        {problem !== "key" && (
          <button type="button" className="primary-sm" onClick={again}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
