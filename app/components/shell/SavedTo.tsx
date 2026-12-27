"use client";

import { ago } from "@/app/lib/format";
import { useActions } from "@/lib/use-actions";
import { useStorageStatus } from "@/lib/use-storage";
import { useWorkspace } from "@/lib/use-workspace";
import { Icon } from "../ui/Icon";

/** The foot of the sidebar: where chats and reports are kept, and whether that needs attention. */
export function SavedTo() {
  const { storage } = useWorkspace();
  const { openSettings } = useActions();
  const { folder, database } = useStorageStatus(storage);
  const places = [folder, database].filter((p) => p !== null);
  const problem = places.find((p) => p.state === "error" || p.state === "needs-permission");
  const synced = Math.max(0, ...places.map((p) => p.lastSync ?? 0));

  const [title, detail] = problem
    ? problem.state === "needs-permission"
      ? [`Reconnect ${problem.name}`, "Chrome needs your permission again"]
      : [`Couldn't save to ${problem.name}`, problem.message ?? "Open storage settings to fix it"]
    : places.length
      ? [
          `Saved to ${places.map((p) => p.name).join(" and ")}`,
          places.some((p) => p.state === "syncing") ? "Saving now" : synced ? `Last saved ${ago(synced)}` : "Not saved there yet",
        ]
      : ["Saved in this browser only", "Keep copies in a folder or database"];

  // the folder can only be reopened from a click, so do it right here
  const act = () => {
    if (folder?.state === "needs-permission") void storage.reopenFolder().then((ok) => ok || openSettings("storage"), () => openSettings("storage"));
    else openSettings("storage");
  };
  return (
    <button type="button" className={`saved-to ${problem ? "problem" : ""}`} onClick={act}>
      <Icon name={problem ? "warning" : places.length ? "check" : "database"} size={16} />
      <span className="lib-text">
        <span className="lib-title">{title}</span>
        <span className="lib-meta">{detail}</span>
      </span>
    </button>
  );
}
