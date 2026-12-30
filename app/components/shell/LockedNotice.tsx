"use client";

import { saveSettings, useSettings } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";

/** Shown once to whoever had chats before these were locked with the passphrase. Forgetting it costs more than it did when they chose it. */
export function LockedNotice() {
  const { openSettings } = useActions();
  if (!useSettings().lockedNews) return null;
  return (
    <div className="notice" role="status">
      <div className="notice-text">
        <strong>Your chats are locked with your passphrase now</strong>
        <span>Nobody else can read what is saved of them, not even askvault’s server. If you forget the passphrase, your chats and reports are lost, so keep it somewhere safe.</span>
      </div>
      <div className="notice-actions">
        <button type="button" className="ghost-sm" onClick={() => openSettings("passphrase")}>
          Passphrase settings
        </button>
        <button type="button" className="primary-sm" onClick={() => saveSettings({ lockedNews: false })}>
          OK
        </button>
      </div>
    </div>
  );
}
