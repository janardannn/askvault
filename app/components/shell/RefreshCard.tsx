"use client";

import { useEffect, useRef, useState } from "react";
import { plural, timeOrDay } from "@/app/lib/format";
import { fromInput, type FolderSource } from "@/lib/folder";
import { useVault } from "@/lib/use-vault";
import { useWorkspace } from "@/lib/use-workspace";
import { messageOf } from "../gate/GateFrame";
import { Icon, IconButton } from "../ui/Icon";

/** Whoever was gone this long may have written something. */
export const AWAY = 20_000;
/** Then the card is small again. */
export const LARGE_FOR = 15_000;
const THANKS_FOR = 5_000;

/**
 * Floats over the chat in browsers that can't look into the folder by
 * themselves (all but Chrome and Edge): from when the notes are, and one press
 * to read them again. It grows when somebody comes back to the window, which is
 * when notes are new. The page isn't reloaded for it, since the browser would
 * forget the folder with that, and the chats would close.
 */
export function RefreshCard({ onFolder }: { onFolder: (source: FolderSource) => Promise<void> }) {
  const { folder, copy } = useWorkspace();
  const { status } = useVault(); // also draws this again once other files were chosen
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [large, setLarge] = useState(true); // it explains itself once
  const [done, setDone] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const gone = useRef(0); // since when nobody is here
  const choosing = useRef(false); // the browser's own window for it takes the focus as well
  const isShown = !copy && folder?.kind === "files" && !!folder.at;

  useEffect(() => {
    if (!isShown) return;
    const field = input.current;
    gone.current = document.hasFocus() ? 0 : Date.now();
    const leave = () => void (gone.current ||= Date.now());
    const back = () => {
      if (gone.current && !choosing.current && Date.now() - gone.current >= AWAY) (setDone(false), setLarge(true));
      chosen();
    };
    // also when the browser doesn't say that its own window took the focus
    const chosen = () => {
      choosing.current = false;
      gone.current = 0;
    };
    const change = () => (document.hidden ? leave() : back());
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", change);
    field?.addEventListener("change", chosen);
    field?.addEventListener("cancel", chosen);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", change);
      field?.removeEventListener("change", chosen);
      field?.removeEventListener("cancel", chosen);
    };
  }, [isShown]);

  useEffect(() => {
    if (!isShown || (!large && !done)) return;
    const timer = setInterval(() => {
      // the button would move away from under the mouse. A click leaves the focus there as well, which is no reason to wait
      if (card.current?.matches(":hover") || card.current?.querySelector(":focus-visible")) return;
      setLarge(false);
      setDone(false);
    }, done ? THANKS_FOR : LARGE_FOR);
    return () => clearInterval(timer);
  }, [isShown, large, done]);

  if (!isShown) return null;
  const changed = status?.changed?.length ?? 0;
  const time = timeOrDay(folder.at!);
  const isLarge = large && !reading && !done;

  async function take(files: FileList) {
    setProblem(null);
    setDone(false);
    setReading(true);
    try {
      const source = fromInput(files);
      if (source.kind === "files" && !source.files.length) return setProblem("There are no notes in that folder.");
      await onFolder(source);
      setLarge(false);
      setDone(true);
    } catch (err) {
      setProblem(messageOf(err));
    } finally {
      setReading(false);
    }
  }

  const [title, more] = problem
    ? [problem, "Choose the folder again."]
    : reading
      ? ["Reading your notes", null]
      : done
        ? ["Refreshed", `Your notes are from ${time} now.`]
        : changed
          ? [`${plural(changed, "note")} changed or moved`, `Refresh to read what is new since ${time}.`]
          : isLarge
            ? ["Added or renamed a note?", `This browser only sees that after a refresh. Your notes are from ${time}.`]
            : [`Notes from ${time}`, null];

  return (
    <div ref={card} className={`refresh-card ${isLarge ? "large" : ""} ${problem || changed ? "stale" : done ? "done" : ""}`}>
      <span className="refresh-icon">
        <Icon name={problem || changed ? "warning" : done ? "check" : "clock"} size={16} />
      </span>
      <p role="status">
        <strong>{title}</strong>
        {more && <span>{more}</span>}
      </p>
      <button
        type="button"
        className="primary-sm"
        disabled={reading}
        title={`Choose ${folder.name} once more. Your browser may call it an upload, but nothing is uploaded. Your chats stay open.`}
        onClick={() => {
          choosing.current = true;
          input.current?.click();
        }}
      >
        <Icon name="retry" size={15} />
        {reading ? "Reading" : "Refresh"}
      </button>
      {isLarge && !problem && !changed && <IconButton icon="close" size={14} label="Make this smaller" onClick={() => setLarge(false)} />}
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
