"use client";

import { createContext, useContext } from "react";
import type { NoteIndex } from "@/app/lib/note-index";
import { useActions, type NoteTarget } from "@/lib/use-actions";

export const NoteIndexContext = createContext<NoteIndex | null>(null);
export const useNoteIndex = () => useContext(NoteIndexContext);

/** Where in a note an answer or report got its facts, when the text itself doesn't say. */
export const LocateContext = createContext<(path: string) => Partial<NoteTarget> | undefined>(() => undefined);

/** Opens a note in the side panel. Reads as part of the sentence, so it wraps like text. */
export function NoteLink({ note, children }: { note: NoteTarget; children?: React.ReactNode }) {
  const { openNote } = useActions();
  const locate = useContext(LocateContext);
  const target = note.startLine || note.heading ? note : { ...locate(note.path), ...note };
  const open = () => openNote(target);
  return (
    <a
      role="button"
      tabIndex={0}
      className="note-link"
      title={`${note.path}${target.startLine ? `, line ${target.startLine}` : ""}`}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        open();
      }}
    >
      {children ?? note.path}
    </a>
  );
}
