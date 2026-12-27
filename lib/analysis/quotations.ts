/**
 * Finds what a text presents as someone's own words, and takes out what nobody
 * wrote. Models write these texts, and sometimes they make quotes up.
 */

import { CITATION } from "./citations";
import type { FoundQuote } from "./quotes";

export interface Sources {
  find: (quote: string) => FoundQuote | null; // in the notes, or in the quotes confirmed before
  names: Iterable<string>; // titles and paths of notes, which may stand in quotation marks too
  question: string;
  missed?: (quotation: Missed) => void; // called for each quotation that couldn't be confirmed
}

/** A quotation that couldn't be confirmed, and what stands around it. */
export interface Missed {
  quote: string; // as written, without its marks
  said: boolean; // the text says that these are someone's words
  block: boolean; // set apart with ">"
  before: string; // in the same paragraph, list item or table row
  after: string; // the same, but all of it for a block quote
  intro: string; // the paragraph that leads up to it, or to the list it is in
}

const LEFT_OUT = "(unconfirmed quote left out)";

// each opening mark, with the marks that can close it
const CLOSED_BY: Record<string, string> = {
  '"': '"”', "“": '”"', "„": '“”"', "‟": '”"', "”": "”", "«": "»", "»": "«»", "‹": "›", "›": "‹›",
  "「": "」", "『": "』", "'": "'’", "‘": "’'", "‚": "‘’'",
};
const ALWAYS_OPENS = "“„‟«‹「『";
const APOSTROPHE = /['’]/;
const SHORTENED = /^(?:\d\ds?|tis|twas|em|til|cause|n)(?![\p{L}\p{N}])/iu; // '90s, 'tis
const WORD = /[\p{L}\p{N}]/u;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;

export const SAID = "wrote|writes?|written|said|says?|stated?|states|noted|quoted?|told|asked|replied|answered|added|concluded|admitted|promised|warned";
const SAID_IT = "wrote|writes?|said|says?|noted|quoted?|replied|concluded"; // "asked", "told" and "added" often take a name or a list
const IN_WORDS = String.raw`in\s+(?:your|my|our|his|her|their)\s+(?:own\s+)?words`;
export const SAID_BEFORE = new RegExp(String.raw`(?:\b(?:${SAID})\b(?:\s+that|,|[^.!?\n]{0,60}[:,])?|\b${IN_WORDS}[:,]?)[\s*_(]*$`, "i");
const SAID_AFTER = new RegExp(String.raw`^[\s*_,]*(?:you|i|we|he|she|they)\s+(?:${SAID})\b`, "i");
const CITED = new RegExp(String.raw`^[\s*_.,;:!?)]*${CITATION}`, "i");
const CITATIONS = new RegExp(CITATION, "gi");
// "What you wrote to Sam:" announces a summary
const WROTE_TO = String.raw`(?<!\b(?:what|that|which|letters?|notes?|messages?|e?mails?)\s+(?:you|i|we)\s+)(?:wrote|said)\s+to\b[^.!?\n]{0,60}?`;
// italics and bold are common, so they count as a quotation only right after "You wrote:" or "You wrote in March:"
const EMPHASISED = new RegExp(
  String.raw`(\b(?:(?:${SAID})(?:\s+(?:in|on|at|last|back|once|earlier|later)\b[^.!?\n]{0,60}?)?|${WROTE_TO}|${IN_WORDS})(?:\s*${CITATION})?\s*:[*_]*\s+)(\*{1,3}|_{1,3})(?![\s*_])([\s\S]{1,2000}?)(?<![\s*_])\2(?![*_])`,
  "gi",
);
// inside a sentence, only a whole phrase of four words or more that starts with a capital and has a citation right after it
const EMPHASISED_INSIDE = new RegExp(
  String.raw`(\b(?:${SAID_IT})(?:\s+that)?\s+)(\*{1,3}|_{1,3})(?=\p{Lu})([^\n]{1,2000}?)(?<![\s*_])\2(?![*_])(?=[.,;]?\s*${CITATION})`,
  "gu",
);
const CITED_PART = new RegExp(String.raw`(\s*${CITATION})`, "i");
const WORK = /\b(?:book|novel|article|essay|paper|film|movie|song|album|podcast|poem|play|series|talk|course|titled|entitled|reading|watching)[\s*_(:]*$/i;
const SMALL_WORD = /^(?:a|an|and|as|at|but|by|for|from|in|into|is|nor|of|on|or|over|the|to|vs|with)$/i;

const MARKS = Object.keys(CLOSED_BY).join("");
const EDGES = new RegExp(String.raw`^(?:[\s.…,*_${MARKS}]|\[(?:…|\.{3})\])+|(?:[\s.…,*_${MARKS}]|\[(?:…|\.{3})\])+$`, "g");
const BLOCK_QUOTE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(?:>\s?)+/;
const NEW_BLOCK = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|\||(?:[-*_]\s*){3,}$)/;
const LIST_ITEM = /^\s*(?:(?:[-*+]|\d+[.)])\s|\|)/; // or a table row
const FENCE = /^\s*(```+|~~~+)/;
const ENTITIES: Record<string, string> = {
  quot: '"', "#34": '"', ldquo: "“", rdquo: "”", bdquo: "„", apos: "'", "#39": "'", lsquo: "‘", rsquo: "’", laquo: "«", raquo: "»",
};

/** Everything a note may be called by. */
export function namesOf(path: string, title = path): string[] {
  const file = path.split("/").at(-1)!;
  return [title, path, file].flatMap((name) => [name, name.replace(/\.md$/i, "")]);
}

/** Shortens what a model wrote while it was stuck on one character, which takes the patterns here very long. */
export const unstuck = (text: string) => text.replace(/([^\p{L}\p{N}\n])\1{99,}/gu, (run) => run.slice(0, 100));

/** `unmatched` counts the quotations that no longer look like one. */
export function checkQuotations(text: string, sources: Sources): { text: string; unmatched: number } {
  const names = new Set([...sources.names].map((n) => n.toLowerCase()));
  let unmatched = 0;
  let intro = "";
  const miss = (quotation: Omit<Missed, "intro">) => {
    unmatched++;
    sources.missed?.({ ...quotation, intro });
  };

  /** What should stand in place of a quotation between marks. `around` is for reporting it, unless where it ends is a guess. */
  function judge(whole: string, inner: string, before: string, after: string, around: Pick<Missed, "before" | "after"> | null): string {
    const words = wordsOf(inner);
    if (!WORD.test(words) || names.has(words.toLowerCase()) || sources.find(words) || sources.find(unnested(words))) return whole;
    const recased = sources.find(otherCase(words));
    if (recased) return whole.replace(words, () => recased.quote);
    const said = SAID_BEFORE.test(before) || SAID_AFTER.test(after);
    const cited = CITED.test(after);
    const long = lengthOf(words) > 2;
    const asked = sources.question.toLowerCase().includes(words.toLowerCase());
    if (!said && (WORK.test(before) || (isTitleCase(words) && (!cited || asked)))) return whole;
    if (!said && !cited && (!long || asked)) return whole;
    if (around) miss({ quote: inner, said, block: false, ...around });
    else unmatched++;
    if (said || (long && (cited || !/^\p{Ll}/u.test(words)))) return LEFT_OUT;
    return inner.replace(/\\$/, "");
  }

  /** "You wrote:" may also stand in the paragraph before. */
  const checkEmphasis = (block: string, before: string) => {
    const check = (whole: string, lead: string, mark: string, inner: string, at: number, all: string) =>
      lengthOf(wordsOf(inner)) > 2
        ? lead + judge(mark + inner + mark, inner, lead, "", { before: all.slice(0, at) + lead, after: all.slice(at + whole.length) })
        : whole;
    // a title or a few names
    const isName = (words: string) => lengthOf(words) <= 3 || isTitleCase(words);
    const checkInside: typeof check = (whole, lead, mark, inner, at, all) => (isName(wordsOf(inner)) ? whole : check(whole, lead, mark, inner, at, all));
    return (before + block).replace(EMPHASISED, check).replace(EMPHASISED_INSIDE, checkInside).slice(before.length);
  };

  function checkMarks(block: string): string {
    const code = [...block.matchAll(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g)].map((m) => [m.index, m.index + m[0].length]);
    const past = (i: number) => code.find(([from, to]) => i >= from && i < to)?.[1];
    let out = "";
    let done = 0;
    for (let i = 0; i < block.length; i++) {
      if (!MARKS.includes(block[i])) continue;
      const skip = past(i);
      if (skip !== undefined) {
        i = skip - 1;
        continue;
      }
      if (!opens(block, i)) continue;
      const close = closeOf(block, i, past);
      let end = close + 1;
      if (close < 0) {
        // a mark that is never closed still makes what follows look quoted
        if (block[i] !== '"' && !ALWAYS_OPENS.includes(block[i])) continue;
        end = i + (new RegExp(String.raw`\s*${CITATION}`, "i").exec(block.slice(i))?.index ?? block.trimEnd().length - i);
      }
      const from = block[i - 1] === "\\" ? i - 1 : i;
      const inner = block.slice(i + 1, close < 0 ? end : close);
      const [before, after] = [block.slice(done, from), block.slice(end)];
      out += before + judge(block.slice(from, end), inner, before, after, close < 0 ? null : { before: block.slice(0, from), after });
      done = end;
      i = end - 1;
    }
    return out + block.slice(done);
  }

  function checkBlockQuote(block: string): string {
    const lead = BLOCK_QUOTE.exec(block)![0];
    const before = unmatched;
    let quoted = false; // only what follows a confirmed quote can be its signature
    const isFine = (line: string): boolean => {
      const words = wordsOf(line.replace(/^\s*\[!\w+\][+-]?/, ""));
      if (!WORD.test(words) || names.has(words.toLowerCase())) return true;
      if (quoted && /^\s*(?:[—–]|--?)\s/.test(line) && lengthOf(words) <= 5) return true;
      const found = !!sources.find(words);
      quoted ||= found;
      return found;
    };
    const checkPart = (part: string): string => {
      if (isFine(part)) return part;
      const lines = part.split("\n").map((line) => ({ line, fine: isFine(line) }));
      return lines
        .flatMap(({ line, fine }, i) => {
          if (fine) return [line];
          if (i && !lines[i - 1].fine) return [];
          const next = lines.findIndex((l, j) => j > i && l.fine);
          const quote = lines.slice(i, next < 0 ? undefined : next).map((l) => l.line).join("\n");
          miss({ quote, said: false, block: true, before: "", after: text });
          return [LEFT_OUT];
        })
        .join("\n");
    };
    const text = block.split("\n").map((line) => line.replace(BLOCK_QUOTE, "")).join("\n");
    // several quotes in one paragraph stand apart by their citations, or by line
    const checked = text
      .split(/(\n[ \t]*\n)/)
      .map((paragraph) => (isFine(paragraph) ? paragraph : paragraph.split(CITED_PART).map(checkPart).join("")))
      .join("");
    if (unmatched === before) return block;
    const rest = lead.replace(/[-*+]|\d+[.)]/g, (m) => " ".repeat(m.length));
    return checked.split("\n").map((line, i) => (i ? rest : lead) + line).join("\n");
  }

  const plain = unstuck(text).replace(/&([a-z]+|#\d+);/gi, (entity, name: string) => ENTITIES[name.toLowerCase()] ?? entity);
  let before = "";
  const checked = blocksOf(plain).map(({ kind, text }) => {
    if (kind === "text" && !text.trim()) return text;
    const done = kind === "code" ? text : kind === "quote" ? checkBlockQuote(text) : checkMarks(checkEmphasis(text, before));
    before = kind === "text" ? `${done}\n\n` : "";
    if (kind === "text" && (!LIST_ITEM.test(text) || /:\W*$/.test(text))) intro = text;
    return done;
  });
  return { text: checked.join("\n"), unmatched };
}

/** Quotation marks belong together only within one paragraph, list item or table row. */
function blocksOf(text: string): { kind: "code" | "quote" | "text"; text: string }[] {
  const blocks: { kind: "code" | "quote" | "text"; text: string }[] = [];
  let fence = "";
  let open = false; // whether the next line can belong to the last block
  for (const line of text.split("\n")) {
    const mark = FENCE.exec(line)?.[1] ?? "";
    const kind = fence || mark ? "code" : BLOCK_QUOTE.test(line) ? "quote" : "text";
    const last = blocks.at(-1);
    // Markdown lets a paragraph run on without repeating the ">"
    const runsOn = open && !!last && (kind === last.kind || last.kind === "quote") && kind !== "code" && !(kind === "text" && NEW_BLOCK.test(line));
    if (runsOn && line.trim()) last.text += `\n${line}`;
    else blocks.push({ kind, text: line });
    open = !!line.trim();
    if (fence) fence = mark.startsWith(fence) ? "" : fence;
    else fence = mark;
  }
  return blocks;
}

function opens(text: string, i: number): boolean {
  if (ALWAYS_OPENS.includes(text[i])) return true;
  const next = text[i + 1] ?? " ";
  if (WORD.test(text[i - 1] ?? "") || /\s/.test(next)) return false;
  return !/['‘]/.test(text[i]) || !SHORTENED.test(text.slice(i + 1, i + 8));
}

function closeOf(text: string, start: number, inCode: (i: number) => number | undefined): number {
  const marks = CLOSED_BY[text[start]];
  const single = APOSTROPHE.test(marks);
  let possessive = -1; // "the users' data" may end here, or be part of the quotation
  for (let i = start + 1; i < text.length; i++) {
    if (single && possessive >= 0 && /['‘]/.test(text[i]) && opens(text, i)) break;
    if (!marks.includes(text[i]) || inCode(i) !== undefined) continue;
    if (!single) return i;
    if (/\s/.test(text[i - 1]) || WORD.test(text[i + 1] ?? "")) continue;
    if (!/s/i.test(text[i - 1]) || !/^\s\p{L}/u.test(text.slice(i + 1, i + 4))) return i;
    if (possessive < 0) possessive = i;
  }
  return possessive;
}

/** What is quoted, without citations, escapes and the punctuation a sentence adds around it. */
const wordsOf = (quotation: string) =>
  quotation.replace(CITATIONS, "").replace(/\\(?![\p{L}\p{N}\s])/gu, "").replace(EDGES, "");

function otherCase(words: string): string {
  const [first] = words;
  const upper = first.toUpperCase();
  return (first === upper ? first.toLowerCase() : upper) + words.slice(first.length);
}

/** Marks inside a quotation change from double to single. */
const unnested = (words: string) => words.replace(/(?<![\p{L}\p{N}])['‘]|['’](?![\p{L}\p{N}])/gu, '"');

/** In words. Scripts without spaces have about two characters to a word. */
export const lengthOf = (text: string) =>
  text.replace(UNSPACED, " ").split(/\s+/).filter((w) => WORD.test(w)).length + (text.match(UNSPACED)?.length ?? 0) / 2;

export function isTitleCase(text: string): boolean {
  const words = text.split(/[\s-]+/).filter((w) => WORD.test(w));
  const capital = (w: string) => /^[^\p{L}\p{N}]*[\p{Lu}\p{N}]/u.test(w);
  return text !== text.toUpperCase() && capital(words[0]) && words.filter(capital).length > 1 && words.every((w) => capital(w) || SMALL_WORD.test(w));
}
