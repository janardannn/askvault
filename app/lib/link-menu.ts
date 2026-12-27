/** The list that opens in the message box after "[[", "@", "#" or "/": when it opens, and what is in it. */

import type { IconName } from "@/app/components/ui/Icon";
import { noteFor } from "@/lib/attach/links";
import { isPicture } from "@/lib/attach/pictures";
import type { Link } from "@/lib/attach/types";
import { readHeading } from "@/lib/engine/parse";
import type { Facets, NoteMeta } from "@/lib/engine/protocol";
import type { Prompt } from "@/lib/prompts";
import type { VaultFile } from "@/lib/vault-files";
import { findNotes } from "./find";
import { ago, count, fileName, folderOf, plural, shortDate } from "./format";
import type { NoteIndex } from "./note-index";

/** A sign that was typed, and what came after it. A choice replaces everything from `start` to `end`. */
export interface Sign {
  kind: "note" | "any" | "tag" | "prompt";
  start: number;
  end: number;
  query: string;
}

export interface Choice {
  /** Stays the same while the list changes around it. */
  id: string;
  icon: IconName;
  label: string;
  hint?: string;
  does: { link: Link } | { prompt: Prompt } | "manage prompts";
}

export interface Group {
  title: string;
  choices: Choice[];
  /** How many more match than are shown. */
  more: number;
}

export interface Menu {
  sign: Sign;
  groups: Group[];
  /** The path of the note whose headings are still being read. */
  reading?: string;
}

/** Headings as trails ("Project > Decisions"), and paragraphs with an id. */
export interface NoteParts {
  headings: string[];
  blocks: { id: string; text: string }[];
}

export interface Sources {
  /** The last edited first. */
  notes: NoteMeta[];
  idx: NoteIndex | null;
  facets: Facets;
  files: VaultFile[];
  chats: { id: string; title: string; updatedAt: number }[];
  reports: { id: string; title: string; createdAt: number }[];
  prompts: Prompt[];
  /** Null while the note is being read. */
  parts: (path: string) => NoteParts | null;
}

const fold = (s: string) => s.normalize("NFC").toLowerCase();
const wordsOf = (s: string) => fold(s).split(/\s+/).filter(Boolean);

// ---- when it opens ----------------------------------------------------------

const BEFORE_A_WORD = /(?:^|[\s([{"'“‘«])$/u;
// what can't come right before "@": the first half of an e-mail address
const ADDRESS = /[\p{Script=Latin}\p{N}._%+-]$/u;
const REST_OF_LINK = /^[^[\]\n]*\]\]/;

/**
 * The signs the caret comes after, the likeliest first. There can be two: "[[Call @bob"
 * may be a note with that name, or a word that isn't a note followed by "@bob".
 */
export function signsAt(text: string, caret: number, tokens: { start: number; end: number }[] = []): Sign[] {
  const from = caret ? text.lastIndexOf("\n", caret - 1) + 1 : 0;
  const line = text.slice(from, caret);
  const found: Sign[] = [];
  const add = (kind: Sign["kind"], at: number, length: number, end = caret) => {
    const start = from + at;
    // a link that is already there, and what is typed after it, isn't a new one
    const inside = tokens.some((t) => (t.start < start && start < t.end) || (kind === "any" && t.start === start && caret >= t.end));
    if (!inside) found.push({ kind, start, end, query: line.slice(at + length) });
  };

  const brackets = line.lastIndexOf("[[");
  if (brackets >= 0 && !/\]\]|\|/.test(line.slice(brackets)))
    add("note", brackets, 2, caret + (REST_OF_LINK.exec(text.slice(caret))?.[0].length ?? 0));

  const at = line.lastIndexOf("@");
  if (at >= 0 && !ADDRESS.test(line.slice(0, at)) && !/^\s/.test(line.slice(at + 1))) add("any", at, 1);

  const hash = line.lastIndexOf("#");
  if (hash >= 0 && BEFORE_A_WORD.test(line.slice(0, hash)) && !/\s/.test(line.slice(hash + 1))) add("tag", hash, 1);

  if (from === 0 && line.startsWith("/")) add("prompt", 0, 1);
  return found;
}

// ---- what is in it ----------------------------------------------------------

const LONG = 50;
const SHORT = 6;

/** What to show at the caret, or null when nothing fits what was typed. */
export function menuAt(text: string, caret: number, tokens: { start: number; end: number }[], from: Sources, dismissed: readonly number[] = []): Menu | null {
  for (const sign of signsAt(text, caret, tokens)) {
    if (dismissed.includes(sign.start)) continue;
    const menu = { note: noteMenu, any: anyMenu, tag: tagMenu, prompt: promptMenu }[sign.kind](sign, from);
    if (menu.reading || menu.groups.length) return menu;
  }
  return null;
}

export const choicesOf = (menu: Menu | null): Choice[] => menu?.groups.flatMap((g) => g.choices) ?? [];

/** For a screen reader. */
export function sayMenu(menu: Menu): string {
  if (menu.reading) return `Reading ${fileName(menu.reading)}`;
  const shown = choicesOf(menu).length;
  const more = menu.groups.reduce((n, g) => n + g.more, 0);
  return more ? `${count(shown)} of ${plural(shown + more, "result")} shown, type to narrow down` : plural(shown, "result");
}

function group<T>(title: string, all: T[], limit: number, choice: (x: T) => Choice): Group[] {
  return all.length ? [{ title, choices: all.slice(0, limit).map(choice), more: Math.max(0, all.length - limit) }] : [];
}

/** What has every word. Names that start with what was typed come first. */
function matching<T>(all: T[], query: string, nameOf: (x: T) => string): T[] {
  const words = wordsOf(query);
  if (!words.length) return all;
  const first: T[] = [];
  const rest: T[] = [];
  for (const x of all) {
    const name = fold(nameOf(x));
    if (words.every((w) => name.includes(w))) (name.startsWith(words[0]) || name.includes(`/${words[0]}`) ? first : rest).push(x);
  }
  return [...first, ...rest];
}

const notesNamed = (notes: NoteMeta[], query: string) => (query.trim() ? findNotes(notes, query, Infinity) : notes);

const noteChoice = (n: NoteMeta): Choice => ({
  id: `note ${n.path}`, icon: "note", label: fileName(n.path), hint: folderOf(n.path) || shortDate(n.modifiedAt), does: { link: { kind: "note", path: n.path } },
});

function noteMenu(sign: Sign, from: Sources): Menu {
  const part = partOf(sign.query, from);
  if (part) {
    const menu = partMenu(sign, part, from.parts(part.path));
    if (menu.reading || menu.groups.length) return menu;
  }
  const notes = notesNamed(from.notes, sign.query);
  return { sign, groups: group(sign.query.trim() ? "Notes" : "Recently edited notes", notes, LONG, noteChoice) };
}

interface Part {
  path: string;
  kind: "heading" | "block";
  query: string;
}

/** The note named before a "#", when there is one. */
function partOf(query: string, { idx }: Sources): Part | null {
  // a name can have a "#" too, so the longest one that is a note wins
  for (let at = query.lastIndexOf("#"); at > 0; at = query.lastIndexOf("#", at - 1)) {
    const rest = query.slice(at + 1);
    const path = noteFor(query.slice(0, at), idx);
    if (path) return rest.startsWith("^") ? { path, kind: "block", query: rest.slice(1) } : { path, kind: "heading", query: rest.replaceAll("#", " ") };
  }
  return null;
}

const lastOf = (trail: string) => trail.split(" > ").at(-1)!;

function partMenu(sign: Sign, { path, kind, query }: Part, parts: NoteParts | null): Menu {
  if (!parts) return { sign, groups: [], reading: path };
  const name = fileName(path);
  if (kind === "block")
    return {
      sign,
      groups: group(`Blocks in ${name}`, matching(parts.blocks, query, (b) => `${b.id} ${b.text}`), LONG, (b) => ({
        id: `block ${b.id}`, icon: "quote", label: `^${b.id}`, hint: b.text, does: { link: { kind: "note", path, block: b.id } },
      })),
    };
  const names = parts.headings.map(lastOf);
  const alone = (h: string) => names.filter((n) => fold(n) === fold(lastOf(h))).length === 1;
  return {
    sign,
    groups: group(`Headings in ${name}`, matching(parts.headings, query, lastOf), LONG, (h) => ({
      id: `heading ${h}`, icon: "right", label: lastOf(h), hint: h.split(" > ").slice(0, -1).join(" > ") || undefined,
      // the short name is enough, unless the note has two headings with it
      does: { link: { kind: "note", path, heading: alone(h) ? lastOf(h) : h } },
    })),
  };
}

function tagMenu(sign: Sign, { facets }: Sources): Menu {
  const tags = matching(facets.tags, sign.query, (t) => t.tag);
  // all of it is there already, so Enter can send the question
  const done = tags.length === 1 && fold(tags[0].tag) === fold(sign.query);
  return { sign, groups: done ? [] : group("Tags", tags, LONG, tagChoice) };
}

const tagChoice = (t: Facets["tags"][number]): Choice => ({
  id: `tag ${t.tag}`, icon: "tag", label: `#${t.tag}`, hint: plural(t.notes, "note"), does: { link: { kind: "tag", tag: t.tag } },
});

function anyMenu(sign: Sign, from: Sources): Menu {
  const { query } = sign;
  const groups = [
    ...group(query ? "Notes" : "Recently edited notes", notesNamed(from.notes, query), SHORT, noteChoice),
    ...group("Folders", matching(from.facets.folders, query, (f) => f.path), SHORT, (f) => ({
      id: `folder ${f.path}`, icon: "folder", label: f.path, hint: plural(f.notes, "note"), does: { link: { kind: "folder", folder: f.path } },
    })),
    ...group("Dates", matching(periods(), query, (p) => p.label), Infinity, (p) => ({
      id: `dates ${p.label}`, icon: "calendar", label: p.label[0].toUpperCase() + p.label.slice(1), hint: spanOf(p), does: { link: { kind: "dates", ...p } },
    })),
    // for people who don't know that "#" lists them
    ...group("Tags", matching(from.facets.tags, query.replace(/^#/, ""), (t) => t.tag), SHORT, tagChoice),
    ...group("Chats", matching(from.chats, query, (c) => c.title), SHORT, (c) => ({
      id: `chat ${c.id}`, icon: "chat", label: c.title, hint: ago(c.updatedAt), does: { link: { kind: "chat", id: c.id, title: c.title } },
    })),
    ...group("Reports", matching(from.reports, query, (r) => r.title), SHORT, (r) => ({
      id: `report ${r.id}`, icon: "report", label: r.title, hint: ago(r.createdAt), does: { link: { kind: "report", id: r.id, title: r.title } },
    })),
    ...group("Pictures and PDFs", matching(from.files, query, (f) => f.path), SHORT, (f) => ({
      id: `file ${f.path}`, icon: f.kind === "picture" ? "picture" : "clip", label: fileName(f.path), hint: folderOf(f.path), does: { link: { kind: "file", path: f.path } },
    })),
  ];
  // "today" means the day, even with a note called "Today's list"
  const exact = (g: Group) => g.choices.some((c) => fold(c.label) === fold(query.trim()));
  return { sign, groups: [...groups.filter(exact), ...groups.filter((g) => !exact(g))] };
}

const FROM: Record<Prompt["source"], string> = { own: "Your prompts", vault: "From your vault", "built-in": "Built in" };

function promptMenu(sign: Sign, { prompts }: Sources): Menu {
  const found = matching(prompts, sign.query, (p) => p.name);
  const groups = (["own", "vault", "built-in"] as const).flatMap((source) =>
    group(FROM[source], found.filter((p) => p.source === source), LONG, (p) => ({ id: `prompt ${p.id}`, icon: "prompt", label: p.name, hint: p.about, does: { prompt: p } })),
  );
  const manage: Choice = { id: "manage", icon: "sliders", label: "Manage prompts", does: "manage prompts" };
  if (found.length || matching([manage], sign.query, (m) => m.label).length) groups.push({ title: "Settings", choices: [manage], more: 0 });
  return { sign, groups };
}

// ---- periods ----------------------------------------------------------------

export interface Period {
  label: string;
  after: string;
  before: string;
}

/** Whole weeks and months, starting on Monday and on the 1st. */
export function periods(now = new Date()): Period[] {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const monday = d - ((now.getDay() + 6) % 7);
  const span = (label: string, from: [number, number, number], to: [number, number, number]): Period => ({ label, after: day(...from), before: day(...to) });
  return [
    span("today", [y, m, d], [y, m, d]),
    span("yesterday", [y, m, d - 1], [y, m, d - 1]),
    span("this week", [y, m, monday], [y, m, monday + 6]),
    span("last week", [y, m, monday - 7], [y, m, monday - 1]),
    span("this month", [y, m, 1], [y, m + 1, 0]),
    span("last month", [y, m - 1, 1], [y, m, 0]),
    span("last 30 days", [y, m, d - 29], [y, m, d]),
    span("this year", [y, 0, 1], [y, 11, 31]),
  ];
}

function day(y: number, m: number, d: number): string {
  const at = new Date(y, m, d, 12);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

const spanOf = ({ after, before }: Period) => (after === before ? shortDate(after) : `${shortDate(after)} to ${shortDate(before)}`);

// ---- parts of a note --------------------------------------------------------

const BLOCK_ID = /(?:^|\s)\^([A-Za-z\d-]+)\s*$/;

export function partsIn(text: string): NoteParts {
  // asking for a heading that can't exist gives the names of all of them, as the engine reads them
  const read = readHeading(text, "\u0000");
  const blocks: NoteParts["blocks"] = [];
  let fence: string | null = null;
  let before = "";
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? null : mark;
    const id = fence || mark ? null : BLOCK_ID.exec(line);
    if (id) blocks.push({ id: id[1], text: plain(line.slice(0, id.index)) || before });
    // an id on a line of its own belongs to what is above it
    else if (line.trim()) before = plain(line);
  }
  return { headings: "headings" in read ? [...new Set(read.headings)] : [], blocks };
}

const plain = (line: string) => line.replace(/^\s*(?:[-*+]|\d+[.)]|>|\|)\s+/, "").replace(/^\[[ x]\]\s+/i, "").trim().slice(0, 120);

// ---- what a link is called --------------------------------------------------

export function linkName(link: Link): string {
  switch (link.kind) {
    case "note":
      return `${fileName(link.path)}${link.heading ? `, ${lastOf(link.heading)}` : link.block ? `, ^${link.block}` : ""}`;
    case "lines":
      return `${fileName(link.path)}, ${link.startLine === link.endLine ? `line ${link.startLine}` : `lines ${link.startLine} to ${link.endLine}`}`;
    case "folder":
      return link.folder;
    case "tag":
      return `#${link.tag}`;
    case "dates":
      return link.label;
    case "file":
      return fileName(link.path);
    case "dropped":
      return link.file.name || "File without a name";
    case "kept": {
      // the pages of a scanned PDF all have its name
      const names = [...new Set(link.attached.map((a) => a.title))];
      return `${names[0] ?? "Nothing"}${names.length > 1 ? ` and ${count(names.length - 1)} more` : ""}`;
    }
    default:
      return link.title;
  }
}

export function linkIcon(link: Link): IconName {
  if (link.kind === "file" || link.kind === "dropped") return isPicture(link.kind === "file" ? link.path : link.file.name) ? "picture" : "clip";
  if (link.kind === "kept") return link.attached[0]?.kind === "picture" ? "picture" : "clip";
  return ({ note: "note", lines: "quote", folder: "folder", tag: "tag", dates: "calendar", chat: "chat", report: "report" } as const)[link.kind];
}

/** Links that stand for notes, which Thorough mode can read. */
export const coversNotes = ({ kind }: Link) => kind === "note" || kind === "lines" || kind === "folder" || kind === "tag" || kind === "dates";
