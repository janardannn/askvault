"use client";

import { useEffect, useState } from "react";
import { downloadText } from "@/app/lib/download";
import { dayString, plural } from "@/app/lib/format";
import { deleteOldData, oldBackup, oldData, type OldData as Found } from "@/lib/old-data";
import { ConfirmButton } from "../ui/controls";
import { ErrorText, messageOf } from "./GateFrame";

/** Only for people who used askvault before there were accounts. */
export function OldData() {
  const [found, setFound] = useState<Found | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    oldData().then((f) => live && setFound(f), () => {});
    return () => void (live = false);
  }, []);
  if (gone) return <p className="old-data" role="status">Everything the old askvault had saved in this browser is deleted.</p>;
  if (!found) return null;
  const items = [found.chats && plural(found.chats, "chat"), found.reports && plural(found.reports, "report"), found.prompts && `${plural(found.prompts, "prompt")} of your own`, found.key && "your encrypted key"].filter(Boolean) as string[];

  const attempt = (work: () => Promise<void>) => {
    setError(null);
    void work().catch((err) => setError(messageOf(err)));
  };
  return (
    <aside className="old-data">
      <p>
        <strong>The old askvault left something in this browser.</strong> {items.length ? `${items.join(", ").replace(/, ([^,]+)$/, " and $1")}. ` : ""}It isn’t used any more.
        {!!(found.chats || found.reports) && " Saved as a file, you can bring chats and reports back under Settings, Database."}
        {!!found.prompts && " The file has your prompts as text."}
      </p>
      <div className="setup-row">
        {!!(found.chats || found.reports || found.prompts) && (
          <button type="button" className="ghost-sm" onClick={() => attempt(async () => downloadText(`askvault-old-${dayString()}.json`, JSON.stringify(await oldBackup(), null, 2), "application/json"))}>
            Save as a file
          </button>
        )}
        <ConfirmButton confirm="Delete it for good?" onConfirm={() => attempt(() => deleteOldData().then(() => setGone(true)))}>
          Delete it
        </ConfirmButton>
      </div>
      <ErrorText text={error} />
    </aside>
  );
}
