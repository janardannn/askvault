"use client";

import { excludedIn, saveSettings, useSettings } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { useWorkspace } from "@/lib/use-workspace";

/** Shown in a vault that leaves folders out because another one does, which may have been this one under another name. */
export function LeftOutNotice() {
  const { vaultId } = useWorkspace();
  const { openSettings } = useActions();
  const settings = useSettings();
  const leftOut = excludedIn(settings, vaultId);
  const folders = (settings.carriedOver[vaultId] ?? []).filter((f) => leftOut.includes(f));
  if (!folders.length) return null;
  return (
    <div className="notice" role="status">
      <div className="notice-text">
        <strong>Also left out here: {folders.join(", ")}</strong>
        <span>You left this out of another vault, or of this one under another name. Notes in there aren’t read or sent unless you change it.</span>
      </div>
      <div className="notice-actions">
        <button type="button" className="ghost-sm" onClick={() => openSettings("vault")}>
          Change in Settings
        </button>
        <button type="button" className="primary-sm" onClick={() => saveSettings((now) => ({ carriedOver: { ...now.carriedOver, [vaultId]: [] } }))}>
          OK
        </button>
      </div>
    </div>
  );
}
