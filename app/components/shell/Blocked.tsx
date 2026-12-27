"use client";

import { useRef, useState } from "react";
import { useLayer } from "@/lib/use-layer";
import { useWorkspace } from "@/lib/use-workspace";
import { Gem } from "../Gem";

/** Only one tab can look after the notes. This one is waiting its turn. */
export function Blocked({ onLock }: { onLock: () => void }) {
  const { engine } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useLayer(box, { onClose: () => {}, trap: true });

  async function takeOver() {
    setBusy(true);
    setFailed(false);
    try {
      const status = await engine.takeOver();
      setFailed(status.state === "blocked");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="blocked">
      <div ref={box} className="dialog blocked-card" role="alertdialog" aria-modal="true" aria-labelledby="blocked-title" aria-describedby="blocked-text">
        <Gem size={40} />
        <h2 id="blocked-title">askvault is open in another tab</h2>
        <p id="blocked-text">
          Only one tab can use your notes at a time. If you continue here, the other tab stops. Your chats and reports are safe either way.
        </p>
        {failed && (
          <p className="set-result bad" role="alert">
            The other tab didn’t let go. Close it, then try again.
          </p>
        )}
        <div className="blocked-actions">
          <button type="button" className="primary" data-autofocus onClick={takeOver} disabled={busy}>
            {busy ? "Moving over" : "Use askvault here"}
          </button>
          <button type="button" className="ghost-sm" onClick={onLock}>
            Lock this tab
          </button>
        </div>
      </div>
    </div>
  );
}
