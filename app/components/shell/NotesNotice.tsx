"use client";

import { ago, plural } from "@/app/lib/format";
import { useWorkspace } from "@/lib/use-workspace";
import { Icon } from "../ui/Icon";

/** Stays above the message box for as long as the model can't read the notes as they are now. */
export function NotesNotice({ onOpenNotes }: { onOpenNotes: () => void }) {
  const { folder, copy } = useWorkspace();
  if (folder && !copy) return null;
  return (
    <div className="standing" role="note">
      <Icon name={copy ? "lock" : "info"} size={15} />
      <p>
        {copy ? (
          <>
            <strong>Using your saved notes, from {ago(copy.at)}.</strong> Changes since then aren’t in them.
            {copy.missing > 0 && ` ${plural(copy.missing, "note")} couldn’t be opened.`}
          </>
        ) : (
          <>
            <strong>The model can’t read your notes here.</strong> Open askvault in Chrome on the computer that has them, or use a saved copy.
          </>
        )}
      </p>
      <button type="button" className="text-btn" onClick={onOpenNotes}>
        {copy ? "Open the folder" : "Open notes"}
      </button>
    </div>
  );
}
