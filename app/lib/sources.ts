/** The notes behind an answer, read from its tool calls. */

import type { Report } from "@/lib/analysis/types";
import { attachedSchema } from "@/lib/attach/schema";
import type { Attached } from "@/lib/attach/types";
import { findMentions, type NoteIndex } from "./note-index";

export type Via = "keyword" | "meaning" | "exact";

export interface SourceSection {
  heading: string;
  startLine: number;
  endLine: number;
  text: string;
  via: Via[];
  /** For a quote in a report: what it shows. */
  claim?: string;
}

export interface Source {
  path: string; // of the note. For anything else that was linked, a name of its own
  cited: boolean; // the answer names it
  /** The one its markers in the answer have, by when it is named first. */
  number?: number;
  read: boolean; // opened, not only found
  sections: SourceSection[];
  /** What the person linked: parts of this note, or the one piece that isn't a note. */
  linked?: Attached[];
}

/** A chat from another device or an early import can hold anything, and one bad piece must not break it. */
export const soundPieces = (pieces: unknown[]): Attached[] =>
  pieces.filter((p): p is Attached => attachedSchema.safeParse(p).success);

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Found {
  path: string;
  read?: boolean;
  section?: SourceSection;
}

/** What one finished tool call returned. Also reads calls saved by earlier versions. */
function foundBy(part: any): Found[] {
  if (part?.state !== "output-available") return [];
  const { output } = part;
  const list: any[] = Array.isArray(output) ? output : [];
  switch (part.type) {
    case "tool-search_notes":
      return list.map((h) => ({
        path: h.path,
        section: { heading: h.heading, startLine: h.startLine, endLine: h.endLine, text: h.text, via: h.via ?? [] },
      }));
    case "tool-find_exact":
      return (output?.hits ?? []).map((h: any) => ({
        path: h.path,
        section: { heading: "", startLine: h.line, endLine: h.line, text: h.text, via: ["exact"] },
      }));
    case "tool-search_vault":
      return list.flatMap((h) =>
        h.matches?.length
          ? h.matches.map((m: any) => ({
              path: h.path,
              section: { heading: "", startLine: m.line, endLine: m.line, text: m.text, via: ["keyword"] },
            }))
          : [{ path: h.path }],
      );
    case "tool-read_note":
      return output?.path ? [{ path: output.path, read: true }] : [];
    default:
      return [];
  }
}

/** `attached` is what was sent with the question. It comes first, in the order it was linked. */
export function sourcesOf(parts: any[], idx: NoteIndex | null, attached: Attached[] = []): Source[] {
  const byPath = new Map<string, Source>();
  const at = (path: string) => {
    let s = byPath.get(path);
    if (!s) byPath.set(path, (s = { path, cited: false, read: false, sections: [] }));
    return s;
  };
  const addSection = (source: Source, section: SourceSection) => {
    const same = source.sections.find((s) => s.startLine === section.startLine && s.endLine === section.endLine);
    if (same) same.via = [...new Set([...same.via, ...section.via])];
    else source.sections.push(section);
  };

  soundPieces(attached).forEach((piece, i) => {
    const source = at(piece.kind === "note" ? piece.path : `${piece.kind} ${i + 1}`);
    (source.linked ??= []).push(piece);
    if (piece.kind !== "note" || !piece.startLine) return;
    const { heading = "", startLine, endLine = startLine, text } = piece;
    addSection(source, { heading, startLine, endLine, text, via: [] });
  });

  for (const part of parts)
    for (const { path, read, section } of foundBy(part)) {
      const source = at(path);
      if (read) source.read = true;
      if (section) addSection(source, section);
    }

  const cited: string[] = [];
  for (const part of parts)
    if (part?.type === "text")
      for (const { path } of findMentions(part.text ?? "", idx)) if (!cited.includes(path)) cited.push(path);
  cited.forEach((path, i) => Object.assign(at(path), { cited: true, number: i + 1 }));

  const rank = (s: Source) => (s.linked ? -1 : s.cited ? cited.indexOf(s.path) : cited.length + (s.read ? 0 : 1));
  return [...byPath.values()].sort((a, b) => rank(a) - rank(b));
}

/** The same for a report: every note it has quotes from, the ones it names first. Grows while the notes are read. */
export function sourcesOfReport({ notes, markdown }: Report, idx: NoteIndex | null): Source[] {
  const named = [...new Set(findMentions(markdown, idx).map((m) => m.path))];
  return notes
    .filter((n) => n.findings.length)
    .map(({ path, findings }) => ({
      path,
      cited: named.includes(path),
      ...(named.includes(path) && { number: named.indexOf(path) + 1 }),
      read: true,
      sections: findings.map(({ claim, quote, line }) => ({ heading: "", startLine: line, endLine: line, text: quote, via: [], claim })),
    }))
    .sort((a, b) => Number(b.cited) - Number(a.cited));
}

/** The numbers of the notes that are named in a text, for its markers. */
export const numbersOf = (sources: Source[]): Map<string, number> => new Map(sources.flatMap((s) => (s.number ? [[s.path, s.number]] : [])));
export const numbersIn = (text: string, idx: NoteIndex | null): Map<string, number> => new Map([...new Set(findMentions(text, idx).map((m) => m.path))].map((path, i) => [path, i + 1]));
