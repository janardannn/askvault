"use client";

import { useEffect, useState } from "react";
import { downloadText } from "@/app/lib/download";
import { dayString, plural } from "@/app/lib/format";
import { makeBackup } from "@/lib/backup";
import { deskIfOpen } from "@/lib/desk";
import { useActions } from "@/lib/use-actions";
import { useUnsaved } from "@/lib/use-unsaved";

const download = async () => downloadText(`askvault-${dayString()}.json`, JSON.stringify(await makeBackup(), null, 2), "application/json");

/** Shown when something can't be saved. A moment without a connection says nothing, since that mends itself. */
export function SaveNotice() {
  const { count, problem, code } = useUnsaved();
  const { openSettings } = useActions();
  const [late, setLate] = useState(false);
  const [failed, setFailed] = useState(false);
  const isUp = !!problem;
  useEffect(() => {
    setLate(false);
    if (!isUp) return;
    const timer = setTimeout(() => setLate(true), code ? 0 : 6_000);
    return () => clearTimeout(timer);
  }, [isUp, code]);
  // signing in happens in another tab, so nothing that is only here gets lost
  useEffect(() => {
    if (code !== "signed-out") return;
    const back = () => document.visibilityState === "visible" && deskIfOpen()?.retry();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [code]);
  if (!isUp || !late) return null;
  const isOut = code === "signed-out";
  return (
    <div className="notice notice-bad" role="alert">
      <div className="notice-text">
        <strong>{isOut ? "You’re signed out." : count ? `${plural(count, "change")} not saved yet.` : "Not everything could be loaded."}</strong>
        <span>
          {isOut ? "Sign in again in a new tab, then come back here. " : `${problem} `}
          {count > 0 && "What you did is still here in this tab, so keep it open."}
        </span>
        {failed && <span>The file couldn’t be made.</span>}
      </div>
      <div className="notice-actions">
        {count > 0 && (
          <button type="button" className="ghost-sm" onClick={() => void download().then(() => setFailed(false), () => setFailed(true))}>
            Download chats
          </button>
        )}
        {code === "no-database" && (
          <button type="button" className="ghost-sm" onClick={() => openSettings("storage")}>
            Open database settings
          </button>
        )}
        {isOut ? (
          <a className="primary-sm" href="/" target="_blank" rel="noopener">
            Sign in
          </a>
        ) : (
          <button type="button" className="primary-sm" onClick={() => deskIfOpen()?.retry()}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
