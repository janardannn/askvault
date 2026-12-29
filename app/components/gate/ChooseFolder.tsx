"use client";

import { useRef, useState } from "react";
import { canKeepFolder, fromDrop, fromInput, type FolderSource } from "@/lib/folder";
import { Icon } from "../ui/Icon";
import { ErrorText, messageOf } from "./GateFrame";

const NOTHING = "There are no notes in that folder. Choose the one that holds your .md files.";
const canceled = (err: unknown) => (err as Error)?.name === "AbortError";

/** The notes folder, by button or by dropping it here, in every browser. */
export function ChooseFolder({
  onFolder,
  last = null,
  busy = false,
  error = null,
  children,
}: {
  onFolder: (source: FolderSource) => Promise<void> | void;
  /** The folder that was open the last time, by name. */
  last?: string | null;
  busy?: boolean;
  error?: string | null;
  /** What else can be done instead. */
  children?: React.ReactNode;
}) {
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // known only in the browser, and this is never drawn on the server
  const keeps = canKeepFolder();

  async function take(find: () => Promise<FolderSource | null> | FolderSource | null, nothing: string) {
    setProblem(null);
    setReading(true);
    try {
      const source = await find();
      if (!source || (source.kind === "files" && !source.files.length)) setProblem(nothing);
      else await onFolder(source);
    } catch (err) {
      if (!canceled(err)) setProblem(messageOf(err));
    } finally {
      setReading(false);
    }
  }
  const pick = () => take(async () => ({ kind: "handle", handle: await window.showDirectoryPicker!({ mode: "read", id: "askvault-vault" }) }), NOTHING);

  return (
    <div className="form">
      <div
        className={`drop-folder ${over ? "over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const items = e.dataTransfer.items;
          void take(() => fromDrop(items), "That isn’t a folder. Drop the folder that holds your notes.");
        }}
      >
        <span className="tile tone-note">
          <Icon name="folder" size={22} />
        </span>
        <button type="button" className="primary" disabled={busy || reading} onClick={() => (keeps ? void pick() : input.current?.click())}>
          {busy || reading ? "Opening" : last ? `Open ${last}` : "Choose the folder"}
        </button>
        <span className="muted">or drop it here</span>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="Folder with your notes"
          {...({ webkitdirectory: "" } as object)}
          onChange={(e) => {
            const field = e.currentTarget;
            // emptying the field empties its list, and choosing the same folder again has to count
            if (field.files?.length) void take(() => fromInput(field.files!), NOTHING).finally(() => (field.value = ""));
          }}
        />
      </div>
      {!keeps && (
        <p className="fineprint">
          Your browser may call this an upload. Nothing is uploaded, askvault only reads the folder here. This browser can’t remember it, so you choose it again each time. Chrome and Edge can.
        </p>
      )}
      <ErrorText text={problem ?? error} />
      {children}
    </div>
  );
}
