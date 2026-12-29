/** What a chat's messages hold of the notes, in a form that quotations can be compared with. */

import type { UIMessage } from "ai";
import { attachedSchema } from "@/lib/attach/schema";
import { ATTACHED } from "@/lib/attach/types";
import type { MessageMeta } from "@/lib/engine/protocol";
import type { Graph } from "@/lib/memory/graph";
import { isTool } from "./tool-text";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A page, a section or a line of a note. */
interface Piece {
  note: string;
  run: string; // pieces of the same run that follow each other belong together
  from: number;
  to: number;
  text: string;
  words?: string; // kept once worked out, since a long chat compares it many times
}

export interface Seen {
  pieces: Piece[];
  paths: string[];
  pages: { run: string; page: number; of: number }[];
  cut: boolean; // a result is missing, or was shortened
  picture: boolean; // one was linked, and it can hold any words
  missing: boolean; // words that were read then aren't here, or not yet: a report, or what isn't saved with a chat
  firstAt: number; // when the report in it was there for the first time, or 0
  writtenAt: number; // and when it was last written
}

const NAMES = "\u0001names"; // no note is called this
const CLEARED = /^\[Result removed/;
const NOT_SAVED = /^\[Result removed: |^"[^\n]*" has no heading "[^\n]*"\.$/; // the second went on with the headings of the note
const EXACT_SHOWN = 40; // lines find_exact lists
const OLD_MATCH = 400; // characters the first version kept of a match
const PDF_PAGE = /^\[Page (\d+)\]$/m; // stands above the text of each page

const kept = new WeakMap<UIMessage, Seen>();

/** Everything one message shows of the notes, or of what the person said. Also reads what earlier versions saved. */
export function seenIn(message: UIMessage): Seen {
  let seen = kept.get(message);
  if (!seen) kept.set(message, (seen = look(message)));
  return seen;
}

const nothing = (): Seen => ({ pieces: [], paths: [], pages: [], cut: false, picture: false, missing: false, firstAt: 0, writtenAt: 0 });

/** What went along from the memory with these messages, as it was then. Null when nobody can tell any more, or while it is locked. */
export function recalledIn(messages: UIMessage[], memory: Graph | null): Seen | null {
  const seen = nothing();
  for (const { metadata } of messages) {
    const { recalled = [], createdAt = "" } = (metadata ?? {}) as Partial<MessageMeta>;
    const then = Date.parse(createdAt);
    for (const id of recalled) {
      const since = memory?.learned.filter((l) => l.at > then && id in l.before).at(-1); // the first change after it
      const entry = since ? since.before[id] : memory?.nodes[id];
      if (!entry || !(entry.at <= then)) return null;
      seen.pieces.push({ note: "", run: "memory", from: 0, to: -1, text: `${entry.title} | ${entry.text}` });
    }
  }
  // the names of the themes go along as well
  if (seen.pieces.length) for (const n of Object.values(memory!.nodes)) if (n.kind === "theme") seen.pieces.push({ note: NAMES, run: NAMES, from: 0, to: -1, text: n.title });
  return seen;
}

function look(message: UIMessage): Seen {
  const seen = nothing();
  const add = (note: unknown, run: string, from: number, to: number, text: unknown) => {
    if (typeof text === "string" && NOT_SAVED.test(text)) seen.missing = true;
    if (typeof text !== "string" || CLEARED.test(text)) seen.cut = true;
    else seen.pieces.push({ note: String(note), run, from, to, text });
  };
  const name = (...names: unknown[]) => {
    for (const text of names.flat()) if (typeof text === "string" && text) add(NAMES, NAMES, 0, -1, text);
  };
  const path = (value: unknown) => {
    name(value);
    if (typeof value === "string") seen.paths.push(value);
  };
  /** The entries of a list that is always there when the step went well. */
  const each = (list: unknown, use: (entry: any) => void) => {
    if (!Array.isArray(list)) seen.cut = true;
    else for (const entry of list) use(Object(entry));
  };

  const page = (note: unknown, run: string, from: number, to: number, of: number, text: unknown) => {
    add(note, run, from, to, text);
    for (let n = from; n <= to; n++) seen.pages.push({ run, page: n, of });
  };
  /** The run a page of a note belongs to, whether it was linked or read with a tool. */
  const runOf = (note: unknown, heading: unknown, modifiedAt: unknown) => JSON.stringify([note, heading, modifiedAt]);
  /** What was sent along with a question. */
  const linked = (a: any) => {
    name(a.title, a.heading, a.filters?.folder, a.filters?.tags);
    for (const p of [a.path, ...(a.paths ?? [])]) path(p);
    if (a.kind === "picture") seen.picture = true;
    else if (a.kind === "note") {
      if (a.pages > 1) page(a.path, runOf(a.path, a.heading, a.modifiedAt), 1, a.page ?? 1, a.pages, a.text);
      else {
        add(a.path, "sections", a.startLine ?? 0, a.endLine ?? -1, a.text);
        if (a.cut) seen.cut = true;
      }
    } else if (a.kind !== "group") {
      // a sentence can go on over the end of a page
      const [start, ...pages] = String(a.text).split(PDF_PAGE);
      const note = `${a.kind} ${a.id ?? a.path ?? a.title}`;
      add(note, "pages", 0, 0, start);
      for (let i = 0; i < pages.length; i += 2) add(note, "pages", Number(pages[i]), Number(pages[i]), pages[i + 1]);
      if (a.cut) seen.cut = true;
    }
  };

  for (const part of message.parts as any[]) {
    if (message.role === "user" && part.type === "text") add("", "said", 0, -1, part.text);
    if (message.role === "user" && part.type === ATTACHED && attachedSchema.safeParse(part.data).success) linked(part.data);
    // a report, whose quotes were checked when it was written
    const about = message.role === "assistant" && part.type === "text" && part.providerMetadata?.askvault;
    if (about?.missing) seen.missing = true;
    else if (about) {
      add("", "report", 0, -1, part.text);
      seen.firstAt = about.firstAt ?? 0;
      seen.writtenAt = about.writtenAt ?? 0;
      for (const p of Array.isArray(about.paths) ? about.paths : []) path(p);
    }
    if (message.role === "user" || !isTool(part)) continue;
    // an answer often says what it looked for, and a message about a failure can list headings
    name(...Object.values(Object(part.input)), part.errorText);
    if (part.state === "output-error") continue;
    if (typeof part.output === "string" && NOT_SAVED.test(part.output)) seen.missing = true;
    const output = Object(part.output);
    switch (part.type) {
      case "tool-search_notes":
        each(part.output, (h) => {
          path(h.path);
          name(h.heading);
          // a saved chat has no headings, and only the last one of them is in the text
          if (!h.heading && h.startLine > 1) seen.cut = true;
          add(h.path, "sections", h.startLine, h.endLine, h.text);
        });
        break;
      case "tool-search_vault":
        each(part.output, (h) => {
          path(h.path);
          for (const m of Array.isArray(h.matches) ? h.matches : []) {
            add(h.path, "lines", 0, -1, m?.text);
            if (m?.text?.length >= OLD_MATCH) seen.cut = true;
          }
        });
        break;
      case "tool-find_exact":
        each(output.hits, (h) => {
          path(h.path);
          add(h.path, "lines", 0, -1, h.text);
          if (/^…|…$/.test(h.text)) seen.cut = true;
        });
        if (output.hits?.length >= EXACT_SHOWN && output.matches > output.hits.length) seen.cut = true;
        break;
      case "tool-list_notes":
        each(output.notes ?? part.output, (n) => {
          path(typeof n.path === "string" ? n.path : n.valueOf());
          name(n.title);
        });
        break;
      case "tool-related_notes":
        each(part.output, (n) => {
          path(n.path);
          name(n.title);
        });
        break;
      case "tool-read_note": {
        const { page: at = 1, pages = 1 } = output;
        path(output.path);
        page(output.path, runOf(output.path, part.input?.heading, output.modifiedAt), at, at, pages, output.content);
        if (output.truncated) seen.cut = true;
        break;
      }
      case "tool-search_web": // an answer can quote a page as well
        name(output.searched, output.summary);
        for (const p of Array.isArray(output.pages) ? output.pages : []) {
          name(p?.title);
          add(`web ${p?.url}`, "web", 0, -1, p?.text || null);
        }
        break;
      case "tool-about_askvault": // nothing about the notes, but an answer can repeat its words
        add("", "about", 0, -1, JSON.stringify(part.output));
        break;
      case "tool-look_in_memory": // it can hold words of the notes, and isn't saved with the chat
        each(output.entries, (e) => add("", "memory", 0, -1, JSON.stringify(e)));
        break;
      case "tool-remember":
      case "tool-ask_back":
      case "tool-suggest_thorough":
        break;
      default:
        seen.cut = true;
    }
  }
  return seen;
}

/** Whether the notes may hold more than what is left of these results. */
export function mayHoldMore(all: Seen[]): boolean {
  const pages = all.flatMap((s) => s.pages);
  const read = new Map<string, Set<number>>();
  for (const p of pages) read.set(p.run, (read.get(p.run) ?? new Set()).add(p.page));
  return !all.some((s) => s.paths.length) || all.some((s) => s.cut) || pages.some((p) => read.get(p.run)!.size < p.of);
}

/** The words of each note, with the pages and sections that follow one another joined. */
export function wordsByNote(all: Seen[]): string[] {
  const notes = new Map<string, Piece[]>();
  for (const piece of all.flatMap((s) => s.pieces)) {
    const pieces = notes.get(piece.note);
    if (pieces) pieces.push(piece);
    else notes.set(piece.note, [piece]);
  }
  return [...notes.values()].map((pieces) => {
    pieces.sort((a, b) => (a.run === b.run ? a.from - b.from : a.run < b.run ? -1 : 1));
    let text = "";
    pieces.forEach((p, i) => {
      const last = pieces[i - 1];
      const goesOn = last?.run === p.run && last.to + 1 === p.from;
      p.words ??= wordsIn(p.text);
      text += (i ? (goesOn ? gap(text, p.words) : " | ") : "") + p.words;
    });
    return text;
  });
}

// these scripts don't put spaces between words
const UNSPACED = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]`;
const HAS_UNSPACED = new RegExp(UNSPACED, "u");
const SPACE_BESIDE = new RegExp(` (?=${UNSPACED})|(?<=${UNSPACED}) `, "gu");
const SPACED_LETTER = new RegExp(`(?!${UNSPACED})[^ |\\ud800-\\udfff]`, "u");

const gap = (before: string, after: string) => (HAS_UNSPACED.test(before.slice(-1)) || HAS_UNSPACED.test(after.slice(0, 1)) ? "" : " ");

const LINKS = /!?\[\[([^\]|\n]{1,300})(?:\|([^\]\n]{1,300}))?\]\]|!?\[([^\]\n]{0,300})\]\([^)\n]{0,2000}\)/g;
const NUMBERS_AND_BOXES = /^[ \t>]*(?:\d{1,3}[.)][ \t]+|(?:[-*+][ \t]+)?\[[ xX]\][ \t]+)/gm;
const TAGS = /<\/?[a-z][^<>\n]{0,300}>|&(?:[a-z]{2,8}|#\d{1,5});/gi;
const UNSEEN = /[*`~]|==|\[\^[^\]\s]{1,30}\]|[\u00ad\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]|(?<=\p{L})['’‘ʼ](?=\p{L})|(?<=\d),(?=\d{3}(?!\d))/gu;

/** Only the words. Capitals, spacing, punctuation and Markdown can differ in a quote that is right. */
export function wordsIn(text: string): string {
  const words = text
    .normalize("NFKC")
    .replace(LINKS, (_, note?: string, alias?: string, label?: string) => alias ?? note ?? label ?? "")
    .replace(NUMBERS_AND_BOXES, " ")
    .replace(TAGS, " ")
    .replace(UNSEEN, "")
    .replace(/(?<=\d)[.,:](?=\d)/g, "\u0001") // "$10" isn't "$10.50"
    .replace(/[^\p{L}\p{M}\p{N}\u0001]+/gu, " ")
    .trim()
    .toLowerCase();
  return HAS_UNSPACED.test(words) ? words.replace(SPACE_BESIDE, "") : words;
}

/** Whether these words stand in the text, not only as part of longer ones. */
export function hasWords(text: string, words: string): boolean {
  const splits = (at: number) => SPACED_LETTER.test(text[at - 1] ?? " ") && SPACED_LETTER.test(text[at] ?? " ");
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1))
    if (!splits(at) && !splits(at + words.length)) return true;
  return false;
}
