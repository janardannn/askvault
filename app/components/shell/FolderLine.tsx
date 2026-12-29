"use client";

import { useRef, useState } from "react";
import { plural, timeOrDay } from "@/app/lib/format";
import { fromInput, type FolderSource } from "@/lib/folder";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { messageOf } from "../gate/GateFrame";
import { Icon } from "../ui/Icon";

/**
 * A slim line over the whole window in browsers that can't look into the folder
 * by themselves (all but Chrome and Edge): from when the notes are, and one
 * press to read them again. The page isn't reloaded for it, since the browser
 * would forget the folder with that, and the chats would close.
 */
export function FolderLine({ onFolder }: { onFolder: (source: FolderSource) => Promise<void> }) {
  const { folder, copy } = useWorkspace();
  const { status } = useVault(); // also draws this again once other files were chosen
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  if (copy || folder?.kind !== "files" || !folder.at) return null;
  const changed = status?.changed?.length ?? 0;
  const time = timeOrDay(folder.at);

  async function take(files: FileList) {
    setProblem(null);
    setReading(true);
    try {
      const source = fromInput(files);
      if (source.kind === "files" && !source.files.length) setProblem("There are no notes in that folder.");
      else await onFolder(source);
    } catch (err) {
      setProblem(messageOf(err));
    } finally {
      setReading(false);
    }
  }

  return (
    <div className={`folder-line ${changed || problem ? "changed" : ""}`} role="status">
      <Icon name={changed || problem ? "warning" : "clock"} size={14} />
      <p>
        {problem ? (
          <strong>{problem}</strong>
        ) : changed ? (
          <strong>
            {plural(changed, "note")} changed or moved since {time}.
          </strong>
        ) : (
          <>
            <strong>Folder from {time}.</strong> <span>This browser doesn’t see notes you add or rename after that.</span>
          </>
        )}
      </p>
      <button type="button" className="ghost-sm" disabled={reading} title={`Choose ${folder.name} once more. Your browser may call it an upload, but nothing is uploaded. Your chats stay open.`} onClick={() => input.current?.click()}>
        <Icon name="retry" size={13} />
        {reading ? "Reading" : "Refresh"}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        aria-label="Your notes folder, once more"
        {...({ webkitdirectory: "" } as object)}
        onChange={(e) => {
          const field = e.currentTarget;
          // emptying the field empties its list, and choosing the same folder again has to count
          if (field.files?.length) void take(field.files).finally(() => (field.value = ""));
        }}
      />
    </div>
  );
}
