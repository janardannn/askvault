/** Finds the text again that a saved chat only names by its place and fingerprint. Whatever isn't the same any more is null. */

import { fingerprintOf, lengthIn } from "../fingerprint";
import { cleanText, readHeading } from "./parse";
import type { NotePlace } from "./protocol";
import { toPages } from "./search";

/** Characters to compare for one place. Only a line of many thousand characters takes that many. */
const MOST_COMPARED = 12_000_000;
/** What `findExact` shows of a line: all of it, or this many characters from a bit before the match. */
const SNIPPET = 300;

/** `raw` is what is in the file now. */
export function recalled(raw: string, place: NotePlace): string | null {
  const size = lengthIn(place.was);
  if (size === null) return null;
  const same = (text: string | undefined) => (text?.length === size && fingerprintOf(text) === place.was ? text : null);
  if (place.startLine) return inLines(cleanText(raw).split("\n").slice(place.startLine - 1, place.endLine ?? place.startLine), size, same);

  const found = place.heading?.trim() ? readHeading(raw, place.heading) : { text: raw };
  if (!("text" in found)) return null;
  // one page, as a tool returns it, or everything up to there, as it is linked
  return same(toPages(found.text)[(place.page ?? 1) - 1]) ?? same(cleanText(found.text).slice(0, size)) ?? same(found.text.slice(0, size));
}

/** All of these lines, or a part of them: some words that were selected, a piece of a long line, or what `findExact` shows. */
function inLines(lines: string[], size: number, same: (text: string) => string | null): string | null {
  const text = lines.join("\n");
  let compared = 0;
  const first = (starts: Iterable<number>, at: (start: number) => string): string | null => {
    for (const start of starts) {
      const part = at(start);
      if (part.length !== size) continue;
      const found = same(part);
      if (found !== null) return found;
      if ((compared += size) > MOST_COMPARED) return null;
    }
    return null;
  };
  const part = (start: number) => text.slice(start, start + size);
  const words = [...text.matchAll(/(?<=^|\s)\S/g)].map((m) => m.index);
  return first([0, ...words], part) ?? (text.length > SNIPPET ? first(upTo(text.length), (start) => around(text, start)) : null) ?? first(upTo(text.length - size + 1), part);
}

function* upTo(end: number): Generator<number> {
  for (let i = 0; i < end; i++) yield i;
}

/** The same as `snippet` in search.ts makes, for a match shortly after `start`. */
function around(line: string, start: number): string {
  const end = Math.min(line.length, start + SNIPPET);
  return (start > 0 ? "…" : "") + line.slice(start, end).trim() + (end < line.length ? "…" : "");
}
