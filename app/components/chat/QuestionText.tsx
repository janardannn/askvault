"use client";

import { useMemo } from "react";
import { findMentions, resolveNote, type NoteIndex } from "@/app/lib/note-index";
import type { Attached } from "@/lib/attach/types";
import type { NoteTarget } from "@/lib/use-actions";
import { NoteLink, useNoteIndex } from "./NoteLinks";
import { targetOf } from "./QuestionPieces";

interface Spot {
  start: number;
  end: number;
  note: NoteTarget;
}

/** Where the question names a note: what was linked then, and any other [[…]] that leads to a note now. */
function spotsIn(text: string, pieces: Attached[], idx: NoteIndex | null): Spot[] {
  if (!idx) return [];
  const spots: Spot[] = [];
  const add = (start: number, end: number, note: NoteTarget) => {
    if (!spots.some((s) => start < s.end && end > s.start)) spots.push({ start, end, note });
  };
  for (const p of pieces) {
    if (p.kind !== "note" || p.via || !p.token || !resolveNote(p.path, idx)) continue;
    for (let at = text.indexOf(p.token); at >= 0; at = text.indexOf(p.token, at + p.token.length)) add(at, at + p.token.length, targetOf(p));
  }
  if (text.includes("[["))
    for (const m of findMentions(text, idx)) if (text.startsWith("[[", m.start)) add(m.start, m.end, { path: m.path, heading: m.heading });
  return spots.sort((a, b) => a.start - b.start);
}

/** The question as it was typed: plain text, with links to the notes it names. */
export function QuestionText({ text, pieces }: { text: string; pieces: Attached[] }) {
  const idx = useNoteIndex();
  const spots = useMemo(() => spotsIn(text, pieces, idx), [text, pieces, idx]);
  if (!spots.length) return text;
  return (
    <>
      {spots.map((s, i) => (
        <span key={s.start}>
          {text.slice(spots[i - 1]?.end ?? 0, s.start)}
          <NoteLink note={s.note}>{text.slice(s.start, s.end)}</NoteLink>
        </span>
      ))}
      {text.slice(spots.at(-1)!.end)}
    </>
  );
}
