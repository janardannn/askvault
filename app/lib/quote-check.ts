/**
 * Finds the quotations in an answer that are in nothing the chat has read. A
 * false alarm is worse here than a miss, so whatever is in doubt is let through.
 */

import type { UIMessage } from "ai";
import { CITATION } from "@/lib/analysis/citations";
import type { Graph } from "@/lib/memory/graph";
import { checkQuotations, isTitleCase, lengthOf, SAID, SAID_BEFORE, unstuck, type Missed } from "@/lib/analysis/quotations";
import { buildNoteIndex, findMentions } from "./note-index";
import { hasWords, mayHoldMore, recalledIn, seenIn, wordsByNote, wordsIn, type Seen } from "./seen-text";

const NONE: string[] = [];
const checked = new WeakMap<UIMessage, string[]>();

/**
 * For a finished answer. Worked out once, since neither it nor what came before it
 * changes, but not before everything it could quote is here. `memory` is null while it is locked.
 */
export function quotesNotFound(messages: UIMessage[], at: number, memory: Graph | null = null): string[] {
  if (messages[at]?.role !== "assistant") return NONE;
  const known = checked.get(messages[at]);
  if (known) return known;
  const before = messages.slice(0, at);
  const all = [...before, messages[at]];
  if (all.some((m) => seenIn(m).missing)) return NONE; // the words may be in there, and it can still come
  const recalled = recalledIn(all, memory);
  if (!recalled) return NONE;
  const quotes = check(messages[at], before, recalled);
  checked.set(messages[at], quotes);
  return quotes;
}

/** "1 quote isn't in the notes this answer read" */
export const quoteWarning = (n: number) => `${n} ${n === 1 ? "quote isn't" : "quotes aren't"} in the notes this answer read`;

const textOf = (m?: UIMessage) => (m?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join("\n\n");
// a cheap first look, since most answers quote nothing
const QUOTED = /["“”„‟«»‹›「『‚]|&(?:quot|#34|[lrb]dquo|[lr]squo|[lr]aquo|apos|#39);|(?<![\p{L}\p{N}])['‘’]\S|^\s*(?:(?:[-*+]|\d+[.)])\s+)*>/mu;
const EMPHASISED = new RegExp(String.raw`\b(?:${SAID}|words)\b[^.!?]{0,80}\s[*_]{1,3}\S`, "i");

const SHORT = 5; // words. Up to here it can be a title, a name or a figure of speech
const LEAST = 3;

function check(answer: UIMessage, before: UIMessage[], recalled: Seen): string[] {
  const text = unstuck(textOf(answer));
  if (!QUOTED.test(text) && !EMPHASISED.test(text)) return NONE;
  const answered = Date.parse((answer.metadata as { createdAt?: string } | undefined)?.createdAt ?? "");
  const everything = [...before.map(seenIn), seenIn(answer), recalled];
  if (everything.some((s) => s.picture)) return NONE; // the words may be in the picture
  // or in a report as it was then. One that was still being read had no words yet
  if (everything.some((s) => s.writtenAt > answered && !(s.firstAt > answered))) return NONE;
  const question = before.filter((m) => m.role === "user").at(-1);
  const near = wordsByNote([seenIn(answer), ...(question ? [seenIn(question)] : [])]);
  const { marked, restore } = markNotes(text, everything.flatMap((s) => s.paths));
  const wantsQuotes = WANTS_QUOTES.test(textOf(question));
  const style = {
    wantsText: !wantsQuotes && WANTS_TEXT.test(textOf(question)),
    wantsQuotes,
    english: isEnglish(text),
    isFound: (line: string) => lengthOf(line) >= LEAST && isIn(near, line),
  };

  const open: { quote: string; sure: boolean }[] = [];
  checkQuotations(marked, {
    find: (quote) => (isIn(near, quote) ? { line: 0, quote } : null),
    names: [],
    question: "",
    missed: (m) => {
      const kind = kindOf(m, style);
      if (kind) open.push({ quote: restore(m.quote), sure: kind === "sure" });
    },
  });
  if (!open.length) return NONE;

  const all = wordsByNote(everything);
  let left = open.filter((q) => !isIn(all, q.quote));
  if (left.length && mayHoldMore(everything)) left = left.filter((q) => q.sure);
  return left.length ? [...new Set(left.map((q) => shown(q.quote)))] : NONE;
}

// ---- comparing ---------------------------------------------------------------

const CUTS = /\s*(?:\(\s*(?:…|\.{3,})\s*\)|(?<!\[)\[[^[\]\n]{1,40}\](?!\()|…|\.{3,})\s*|(?<=[.!?:;。！？]["'”’»)*_]*)\s+/u;
const LABEL = /^[\s*_>]*(?:\([^()\n]{1,40}\)|[^:.!?\n]{1,40}:)[\s*_]+/; // "2 October:"
const LONGEST_SIGNATURE = 6; // words
const SIGNATURE = /\s*(?:(?:—|–|--)[^\n—–]{1,80}|\([^()\n]{1,80}\)?)\s*$/; // "— Harbour app, October"

/** Word for word, or in pieces that all come from one note. Each line of a block quote stands for itself. */
function isIn(notes: string[], quote: string): boolean {
  const inOne = (pieces: string[]) => !pieces.length || notes.some((n) => pieces.every((p) => hasWords(n, p)));
  const whole = wordsIn(quote);
  return !whole || inOne([whole]) || quote.split("\n").every((line) => inOne(piecesOf(line)));
}

/** Between "..." and between sentences. What a model puts around them, such as a date, is left aside. */
function piecesOf(line: string): string[] {
  const pieces = line.replace(SIGNATURE, (end) => (lengthOf(end) > LONGEST_SIGNATURE ? end : "")).replace(LABEL, "").split(CUTS).map(wordsIn).filter(Boolean);
  const long = pieces.filter((p) => lengthOf(p) >= LEAST);
  return long.length ? long : pieces;
}

// ---- what counts -------------------------------------------------------------

const CITED = new RegExp(CITATION, "i");
const VERB = new RegExp(String.raw`\b(?:${SAID})\b`, "gi");
// "you could write", "nothing in your notes says", and what the assistant says about itself
const NOT_SAID = /\b(?:not|never|no|none|nothing|nobody|nowhere|neither|nor|without|could|might|may|can|would|should|must|will|to|if|let|please|I)\b|n['’]t\b|['’](?:d|ll)\b/i;
const ADVICE =
  /\b(?:could|might|should|would|let['’]s|try|consider|suggest\w*|recommend\w*|propos\w*|ideas?|way to|draft\w*|version|wording|rewr\w+|rephras\w*|reword\w*|shorten\w*|summar\w+|paraphras\w*|search\w*|look(?:ed|ing|s)? for|quer(?:y|ies)|ask(?:ed|ing)?|rename|add|create|replace|change|template|instead|imagine|if|no|not|never|nothing|none|nowhere|without|neither|probably|perhaps|maybe)\b|n['’]t\b|['’]d\b/i;
const EXAMPLE = /\b(?:e\.g\.|examples?|instance|such as|like|means?|meaning|call(?:ed|s)?|known as|stands? for|short for|saying|proverb|phrase|names?|named|titled?|label\w*|button|error|message)\b/i;
const TRANSLATED = /\btranslat|\boriginal\b/i;
const DENIED = /\b(?:not|never|nowhere|no)\b|n['’]t\b/i;
// the assistant speaks to the person, and notes rarely do
const CALLOUT = /^[\s*_#]*(?:\[!|\p{Extended_Pictographic}|(?:note|tip|warning|important|caution|info|summary|tl;?dr|reminder|short answer|in short|bottom line|verdict|conclusion|(?:the |my )?(?:key |main )?(?:point|takeaway|answer)|you|your)\b)/iu;
const REQUEST = String.raw`(?:^|[.!?]\s+|\b(?:please|(?:can|could|would|will) you|help me(?: to)?)\s+)`;
const WANTS_TEXT = new RegExp(
  [
    String.raw`\b(?:draft|rewrite|rephrase|reword|compose|translate|paraphrase|shorten|brainstorm|suggest|polish|proofread|(?:some|give me|ideas for) (?:titles?|names?|slogans?|headlines?))\b`,
    String.raw`\b(?:taglines?|pitch|slogans?|mottos?|captions?|proverbs?|flashcards?)\b`,
    String.raw`(?<!\bdid (?:I|we|you|he|she|they) )\bwrite (?:to )?(?:(?!about|in|on|that|down)[\w'’]+ ){0,2}(?:me|a|an|some)\b`,
    String.raw`${REQUEST}(?:write|reply|respond|continue|improve|edit|fix|correct|pitch|tweet|turn|make (?:it|this|me|an?)(?! (?:list|table|overview|summary)))\b`,
  ].join("|"),
  "imu",
);
const WANTS_QUOTES = /\bquot|\bverbatim\b|\bword for word\b|\bexact (?:words?|wording|phrase)|\bdid (?:I|we|he|she|they|\p{Lu}\p{L}+)(?: \p{L}+)? (?:write|say|note)\b/iu;

interface Style {
  wantsText: boolean; // the question asks for a text
  wantsQuotes: boolean; // or for what someone wrote
  english: boolean;
  isFound: (line: string) => boolean;
}

/** "sure" is said to be from the notes or the person, "maybe" only looks it. Null for anything else. */
function kindOf(m: Missed, { wantsText, wantsQuotes, english, isFound }: Style): "sure" | "maybe" | null {
  const words = lengthOf(m.quote);
  if (words < LEAST) return null;
  const starts = !/[\p{L}\p{N}[]/u.test(m.before); // so what comes before it is the paragraph above
  const lead = lastSentence(starts ? m.intro : m.before);
  const rest = m.block ? m.after : /^[.!?]?[^.!?\n]*/.exec(m.after)![0];
  if (TRANSLATED.test(lead) || TRANSLATED.test(rest)) return null;

  const said = (m.said || (starts && SAID_BEFORE.test(lead))) && isSaid(lead, m.after);
  if (words <= SHORT) return said ? "maybe" : null;
  if (said) return "sure";
  if (wantsText || ADVICE.test(starts ? m.intro : lead) || (m.block ? CALLOUT.test(m.quote) : DENIED.test(rest) || isTitleCase(m.quote.trim()))) return null;
  const leads = !starts || /^\s*#|:\W*$/.test(lead);
  if (CITED.test(rest) || (leads && CITED.test(lead))) return "sure";
  if (!english || EXAMPLE.test(lead) || /[?？]\W*$/.test(m.quote) || (m.block && CALLOUT.test(m.intro))) return null;
  // models also set their own words apart, so a block without a source needs another sign
  if (m.block) return wantsQuotes || m.after.split("\n").some(isFound) ? "maybe" : null;
  return /^\W*\p{Ll}/u.test(m.quote) ? null : "maybe";
}

/** What leads up to a quote without a source can only be judged in English. */
function isEnglish(text: string): boolean {
  const words = text.match(/[\p{L}\p{M}]+/gu) ?? [];
  return words.filter((w) => /^(?:the|and|you|your|to|that|it|with)$/i.test(w)).length > words.length * 0.05;
}

/** The part after the last full stop, or after a line above it. */
const lastSentence = (text: string) => text.trimEnd().split(/(?<=[.!?]["”’)*_]*)\s+(?=[*_`("“]*[\p{Lu}[])|\n/u).at(-1)!;

/** Whether the verb before a quotation, or right after it, really says that these are someone's words. */
function isSaid(lead: string, after: string): boolean {
  const verb = [...lead.matchAll(VERB)].at(-1);
  if (!verb) return !/^\W*I\b/.test(after);
  const subject = lead.slice(0, verb.index).split(/\s+/).slice(-6).join(" ");
  // "You asked ..." is about this chat
  return !NOT_SAID.test(subject) && !(/^asked/i.test(verb[0]) && /\byou\b/i.test(subject));
}

// ---- notes named in the answer -----------------------------------------------

const FIRST = 1_000_000; // far from any "[3]" a model writes itself
const NOTE_LINK = /\[[^\]\n]*\]\([^)\n]*\.md\b[^)\n]*\)/gi;
const OTHER_PATH = /[^\s()[\]"“”`*|]{1,300}\.md\b(?::\d+|#L\d+)?/gi;

/** Puts a number in place of each note the answer names, which is how checkQuotations knows a source. */
function markNotes(text: string, paths: string[]) {
  const names: string[] = [];
  const mark = (name: string) => `[${FIRST + names.push(name) - 1}]`;
  const linked = text.replace(NOTE_LINK, mark);
  let marked = "";
  let at = 0;
  for (const m of findMentions(linked, buildNoteIndex("", [...new Set(paths)]))) {
    marked += linked.slice(at, m.start) + mark(linked.slice(m.start, m.end));
    at = m.end;
  }
  marked = (marked + linked.slice(at)).replace(OTHER_PATH, mark).replace(/\(\s*`?(\[\d{7}\])`?\s*\)/g, "$1");
  return { marked, restore: (s: string) => s.replace(/\[(\d{7})\]/g, (m, n: string) => names[Number(n) - FIRST] ?? m) };
}

const shown = (quote: string) => quote.replace(/[*`]+/g, "").replace(/\s+/g, " ").replace(/^[\s"“”„‘’']+|[\s"“”‘’',;:]+$/g, "");
