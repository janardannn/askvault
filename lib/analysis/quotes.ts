/**
 * Checks that a quote really is in a note. Only looks may differ: spacing,
 * quote marks, dash style and Markdown emphasis. The words may not.
 */

export interface FoundQuote {
  line: number; // 1-based
  quote: string; // the note's own wording, without emphasis marks
}

const DASHES = "\\-‐‑‒–—―−";
const DOUBLE = "\"“”„‟";
const SINGLE = "'‘’‚‛";
const TOKEN = new RegExp(
  `(?<dash>\\s*[${DASHES}]+\\s*)|(?<space>\\s+)|(?<mark>[*_]+|~~|==)|(?<double>[${DOUBLE}])|(?<single>[${SINGLE}])|[^\\s${DASHES}*_~=${DOUBLE}${SINGLE}]+|[~=]`,
  "gu",
);
const WORD = /[\p{L}\p{N}\p{M}]/u;
const LETTER = /\p{L}/u;
// these scripts don't put spaces between words, so a quote may start anywhere
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

const MIN_CHARACTERS = 8;
const MIN_UNSPACED = 5;

/** "2 * 3" and "snake_case" aren't emphasis, "**bold**" is. */
function isEmphasis(mark: string, before: string, after: string): boolean {
  const open = !before || /\s/.test(before);
  const close = !after || /\s/.test(after);
  if (open && close) return false;
  if (WORD.test(before) && WORD.test(after))
    return mark[0] === "*" && LETTER.test(before) && LETTER.test(after);
  return true;
}

function plain(text: string) {
  const out: string[] = [];
  const shown: string[] = [];
  // where each piece of the plain text came from
  const plainAt: number[] = [];
  const textAt: number[] = [];
  let length = 0;
  for (const m of text.matchAll(TOKEN)) {
    const { dash, space, mark, double, single } = m.groups!;
    const end = m.index + m[0].length;
    if (mark && isEmphasis(mark, text[m.index - 1] ?? "", text[end] ?? "")) continue;
    const piece = dash ? "-" : space ? " " : double ? '"' : single ? "'" : m[0];
    plainAt.push(length);
    textAt.push(m.index);
    out.push(piece);
    shown.push(dash || space ? m[0].replace(/\s+/g, " ") : m[0]);
    length += piece.length;
  }
  return { plain: out.join(""), shown: shown.join(""), plainAt, textAt };
}

/** Reads a note once, so many quotes can be checked against it. */
export function quoteChecker(note: string) {
  // the same accented letter can be typed in two ways
  const text = note.normalize("NFC");
  const source = plain(text);

  const origin = (at: number) => {
    let low = 0;
    let high = source.plainAt.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (source.plainAt[mid] <= at) low = mid;
      else high = mid - 1;
    }
    return source.textAt[low] + (at - source.plainAt[low]);
  };

  function find(quote: string): FoundQuote | null {
    const wanted = plain(quote.normalize("NFC")).plain.trim();
    if (!wanted) return null;
    for (let at = source.plain.indexOf(wanted); at !== -1; at = source.plain.indexOf(wanted, at + 1)) {
      const end = at + wanted.length;
      if (splitsWord(source.plain, at) || splitsWord(source.plain, end)) continue;
      const from = origin(at);
      const to = end < source.plain.length ? origin(end) : text.length;
      return { line: text.slice(0, from).split("\n").length, quote: plain(text.slice(from, to)).shown.trim() };
    }
    return null;
  }

  return {
    find,
    /** Null when the quote isn't there, or is too short to prove anything. */
    verify: (quote: string) => (isTrivial(quote) ? null : find(quote)),
  };
}

export function verifyQuote(note: string, quote: string): FoundQuote | null {
  return quoteChecker(note).verify(quote);
}

function splitsWord(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return false;
  // whole characters, not halves of a surrogate pair
  const before = [...text.slice(Math.max(0, at - 2), at)].at(-1)!;
  const after = [...text.slice(at, at + 2)][0];
  if (UNSPACED.test(before) || UNSPACED.test(after)) return false;
  if (WORD.test(before) && WORD.test(after)) return true;
  // "$10" isn't a quote from "$10.50"
  return /\d[.,]\d/.test(text.slice(Math.max(0, at - 2), at + 2));
}

function isTrivial(quote: string): boolean {
  const { plain: text } = plain(quote);
  const characters = [...text].filter((c) => WORD.test(c));
  if (characters.filter((c) => UNSPACED.test(c)).length >= MIN_UNSPACED) return false;
  const words = text.split(/[\s-]+/).filter((w) => WORD.test(w));
  return words.length < 2 || characters.length < MIN_CHARACTERS;
}
