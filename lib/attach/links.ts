/** Links in the message box: what they are called, the text that stands for them, and the notes they cover. */

import type { NoteIndex } from "@/app/lib/note-index";
import { fold } from "../engine/filters";
import { allRead } from "../engine/first-reading";
import { cleanText, countTokens, linkKey, readHeading } from "../engine/parse";
import type { Engine, Facets, Filters } from "../engine/protocol";
import { isPdf } from "./documents";
import { isPicture } from "./pictures";
import type { Attached, AttachedPicture, Link, Linked } from "./types";

export type NoteLink = Extract<Link, { kind: "note" }>;

/** How many of the notes that a note links to come along with it. */
export const MOST_ALONG = 10;

/** The same for two links to the same thing. */
export function keyOf(link: Link): string {
  switch (link.kind) {
    case "note":
      return JSON.stringify(["note", link.path, fold(link.heading ?? ""), fold(link.block ?? "")]);
    case "lines":
      return JSON.stringify(["lines", link.path, link.startLine, link.endLine, link.was ?? link.text]);
    case "folder":
      return JSON.stringify(["folder", link.folder]);
    case "tag":
      return JSON.stringify(["tag", fold(link.tag)]);
    case "dates":
      return JSON.stringify(["dates", link.after ?? "", link.before ?? ""]);
    case "file":
      return JSON.stringify(["file", link.path]);
    default:
      return JSON.stringify([link.kind, link.id]);
  }
}

// ---- the text that stands for a link -----------------------------------------

/** Text for the box that stands for this link, or null for kinds that only show in the row above it. */
export function tokenFor(link: Link, idx: NoteIndex | null): string | null {
  switch (link.kind) {
    case "note": {
      const path = link.path.replace(/\.md$/i, "");
      const name = path.slice(path.lastIndexOf("/") + 1);
      const isOnly = idx && !namesakes(name, idx).some((n) => n.path !== link.path);
      return `[[${isOnly ? name : path}${placeText(link)}]]`;
    }
    case "folder":
      return `@${link.folder}`;
    case "tag":
      return `#${link.tag}`;
    case "dates":
      return `@${link.label}`;
    case "chat":
    case "report":
      return `@“${link.title.replace(/\s+/g, " ").trim() || "Untitled"}”`;
    case "file":
      return `@${link.path.slice(link.path.lastIndexOf("/") + 1)}`;
    default:
      return null;
  }
}

/** The way Obsidian writes it: "#Project#Decisions", without the signs that would end the link. */
function placeText({ heading, block }: NoteLink): string {
  if (block) return `#^${block}`;
  const names = (heading ?? "").split(" > ").map((h) => h.replace(/[[\]|#^\s]+/g, " ").trim());
  return names.filter(Boolean).map((h) => `#${h}`).join("");
}

// ---- which note a name means --------------------------------------------------

interface Named {
  path: string;
  key: string;
}

const known = new WeakMap<NoteIndex, Map<string, Named[]>>();
const lastPart = (key: string) => key.slice(key.lastIndexOf("/") + 1);

/** The notes with this name, in any folder. */
function namesakes(name: string, idx: NoteIndex): Named[] {
  let names = known.get(idx);
  if (!names) {
    known.set(idx, (names = new Map()));
    for (const path of new Set(idx.byName.values())) {
      const key = linkKey(path);
      const same = names.get(lastPart(key));
      if (same) same.push({ path, key });
      else names.set(lastPart(key), [{ path, key }]);
    }
  }
  return names.get(lastPart(linkKey(name))) ?? [];
}

/**
 * The note that "Roadmap" or "Work/Roadmap" leads to. When several could be
 * meant, that is the one nearest to the note the link is in, or none without one.
 */
export function noteFor(name: string, idx: NoteIndex | null, from?: string): string | null {
  const key = linkKey(name);
  if (!key || !idx) return null;
  const found = namesakes(name, idx).filter((n) => n.key === key || n.key.endsWith(`/${key}`));
  const exact = found.find((n) => n.key === key);
  if (exact || found.length < 2) return (exact ?? found[0])?.path ?? null;
  if (from === undefined) return null;
  const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
  const distance = ({ path }: Named) => (folder(path) === folder(from) ? 0 : path.split("/").length);
  return found.sort((a, b) => distance(a) - distance(b) || a.path.localeCompare(b.path))[0].path;
}

/** What is between the brackets: "Note", "Note#Heading", "Note#^block", each with "|another name" or without. */
function readName(inner: string, find: (name: string) => string | null): NoteLink | null {
  const all = inner.split("|")[0].replace(/\\$/, "");
  // names can have these signs too, so the longest one that is a note wins
  for (let at = all.length; at > 0; at = Math.max(all.lastIndexOf("#", at - 1), all.lastIndexOf("^", at - 1))) {
    const path = find(all.slice(0, at));
    if (path) return { kind: "note", path, ...placeIn(all.slice(at)) };
  }
  return null;
}

function placeIn(rest: string): Pick<NoteLink, "heading" | "block"> {
  const block = /^#?\^(.+)$/.exec(rest)?.[1].trim();
  if (block) return { block };
  const heading = rest.split("#").map((h) => h.trim()).filter(Boolean).join(" > ");
  return heading ? { heading } : {};
}

// ---- links in the text --------------------------------------------------------

const TAG = /#([^\s#]{1,200})/g;
const WORD = /[\p{L}\p{N}\p{M}_]/u;
// these scripts don't put spaces between words
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** "#" and "@" mean something else in here: links to notes, other links, and addresses. */
const ELSEWHERE = /\[\[(?:(?!\[\[)[^\n]){1,500}?\]\]|\[[^[\]\n]{0,500}\]\([^()\n]{0,2000}\)|\b(?:[a-z][a-z\d+.-]{1,30}:\/\/|www\.)[^\s<>]+/gi;

interface Spot {
  start: number;
  end: number;
  linked: Linked;
}

/** What text typed by hand means, or null. */
interface ByHand {
  note: (inner: string) => Linked | null;
  tag: (name: string) => Linked | null;
}

function spotsIn(text: string, chosen: Linked[], byHand: ByHand): Spot[] {
  const spots: Spot[] = [];
  const add = (start: number, end: number, linked: Linked) => spots.push({ start, end, linked });
  const isFree = (start: number, end: number) => spots.every((s) => end <= s.start || start >= s.end);
  const elsewhere = [...text.matchAll(ELSEWHERE)].map((m) => [m.index, m.index + m[0].length]);
  const counts = (at: number) => !elsewhere.some(([start, end]) => at > start && at < end);

  // the longest first, so that "@Work" isn't found inside "@Work/Clients". Tags are found further down
  const tokens = new Set(chosen.flatMap(({ token }) => (token && !token.startsWith("#") ? [token] : [])));
  for (const token of [...tokens].sort((a, b) => b.length - a.length)) {
    const places: number[] = [];
    for (let at = text.indexOf(token), end = 0; at >= 0; at = text.indexOf(token, Math.max(at + 1, end))) {
      if (!isFree(at, at + token.length) || (token[0] === "@" && !(counts(at) && standsAlone(text, at, at + token.length)))) continue;
      places.push(at);
      end = at + token.length;
    }
    // two chats can have the same title. If one of them was taken out again, the newest is meant
    const same = chosen.filter((c) => c.token === token);
    const skip = Math.max(0, same.length - places.length);
    places.forEach((at, i) => add(at, at + token.length, same[Math.min(i + skip, same.length - 1)]));
  }

  for (let at = text.indexOf("[["); at >= 0; at = text.indexOf("[[", at + 1)) {
    const line = text.slice(at + 2, at + 502).split("\n", 1)[0];
    // a name can end with a bracket of its own
    for (let end = line.indexOf("]]"); end >= 0; end = line[end + 2] === "]" ? end + 1 : -1) {
      const linked = byHand.note(line.slice(0, end));
      if (!linked) continue;
      const [start, stop] = [text[at - 1] === "!" ? at - 1 : at, at + end + 4];
      if (isFree(start, stop)) add(start, stop, linked);
      break;
    }
  }

  for (const { index: at, 1: name } of text.matchAll(TAG)) {
    if (!counts(at) || !isFree(at, at + 1) || /[/&#]/.test(text[at - 1] ?? "") || !startsAlone(text, at)) continue;
    for (let end = name.length; end > 0; end--) {
      const linked = isWholeTag(name, end) && byHand.tag(fold(name.slice(0, end)));
      if (!linked) continue;
      add(at, at + 1 + end, linked);
      break;
    }
  }
  return spots.sort((a, b) => a.start - b.start);
}

const joins = (char: string) => WORD.test(char) && !UNSPACED.test(char);
const startsAlone = (text: string, at: number) => !joins([...text.slice(Math.max(0, at - 2), at)].at(-1) ?? "");

/** Whether a token isn't a part of a longer word or path. */
function standsAlone(text: string, start: number, end: number): boolean {
  const last = [...text.slice(Math.max(start, end - 2), end)].at(-1)!;
  const [next = "", afterNext = ""] = text.slice(end, end + 4);
  return startsAlone(text, start) && !(joins(last) && joins(next)) && !(next === "/" && WORD.test(afterNext));
}

/** "health" in "health-" is all of it, but not in "healthy", "health-log" or "health/sleep". */
function isWholeTag(name: string, end: number): boolean {
  const rest = name.slice(end);
  if (/^[-_/]*$/.test(rest) || !/^[\p{L}\p{N}\p{M}_/-]/u.test(rest)) return true;
  return !/^\p{M}/u.test(rest) && (UNSPACED.test(rest[0]) || UNSPACED.test(name[end - 1]));
}

const tagsOf = new WeakMap<Facets, Map<string, string>>();
function realTag(name: string, facets: Facets): string | undefined {
  let tags = tagsOf.get(facets);
  if (!tags) tagsOf.set(facets, (tags = new Map(facets.tags.map(({ tag }) => [fold(tag), tag]))));
  return tags.get(name);
}

/**
 * Every link the text names: `[[…]]` that leads to a real note, `#tag` that
 * exists, and the tokens that were chosen from the list and are still there.
 * In the order of the text, each once.
 */
export function linksInText(text: string, chosen: Linked[], idx: NoteIndex | null, facets: Facets): Linked[] {
  // what was chosen knows more than its text, such as whether linked notes come along
  const own = new Map(chosen.filter((c) => c.token).map((c) => [c.key, c]));
  const linked = (link: Link | null): Linked | null => link && (own.get(keyOf(link)) ?? { key: keyOf(link), link });
  const ownTags = new Map([...own.values()].flatMap((c) => (c.link.kind === "tag" ? [[fold(c.link.tag), c.link.tag]] : [])));
  const spots = spotsIn(text, chosen, {
    note: (inner) => linked(readName(inner, (name) => noteFor(name, idx))),
    tag: (name) => {
      const tag = ownTags.get(name) ?? realTag(name, facets);
      return linked(tag === undefined ? null : { kind: "tag", tag });
    },
  });
  const found = new Map<string, Linked>();
  for (const { start, end, linked } of spots) {
    const token = text.slice(start, end);
    if (!found.has(linked.key)) found.set(linked.key, linked.token === token ? linked : { ...linked, token });
  }
  return [...found.values()];
}

/** Where the links are in the text, also where one is written a second time. */
export function tokensIn(text: string, links: Linked[]): { start: number; end: number; key: string }[] {
  const nameOf = (inner: string) => fold(inner.split("|")[0].trim());
  const notes = new Map<string, Linked>();
  const tags = new Map<string, Linked>();
  for (const linked of links) {
    const inner = /^!?\[\[(.*)\]\]$/.exec(linked.token ?? "")?.[1];
    if (inner) notes.set(nameOf(inner), linked);
    if (linked.token && linked.link.kind === "tag") tags.set(fold(linked.link.tag), linked);
  }
  const spots = spotsIn(text, links, { note: (inner) => notes.get(nameOf(inner)) ?? null, tag: (name) => tags.get(name) ?? null });
  return spots.map(({ start, end, linked }) => ({ start, end, key: linked.key }));
}

// ---- from what was sent back to links -------------------------------------------

/** What to put back in the box when a question is edited. */
export function linksOf(attached: Attached[], elsewhere = false): Linked[] {
  const found = new Map<string, Linked>();
  const add = (link: Link, token?: string) => {
    const key = keyOf(link);
    if (!found.has(key)) found.set(key, { key, link, ...(token && { token }) });
  };
  const keep = (pieces: Attached[]) => add({ kind: "kept", id: crypto.randomUUID(), attached: pieces });

  let file: AttachedPicture[] = []; // the pages so far of a scanned PDF from outside the vault
  const endFile = () => {
    if (file.length) keep(file);
    file = [];
  };
  for (const piece of attached) {
    if ("via" in piece && piece.via) continue;
    const goesOn = piece.kind === "picture" && !piece.path && piece.page && file.at(-1)?.title === piece.title && piece.page > (file.at(-1)?.page ?? Infinity);
    if (!goesOn) endFile();
    switch (piece.kind) {
      case "note": {
        const { path, heading, block, startLine, endLine = startLine, text } = piece;
        const more = piece.more || attached.some((a) => "via" in a && a.via === path);
        if (startLine && !heading && !block) add({ kind: "lines", path, startLine, endLine: endLine!, text, ...(piece.was && { was: piece.was }), ...((elsewhere || piece.elsewhere) && { elsewhere: true }) });
        else add({ kind: "note", path, ...(heading && { heading }), ...(block && { block }), ...(more && { more }) }, piece.token);
        break;
      }
      case "group": {
        const { folder, tags, after, before } = piece.filters;
        if (folder) add({ kind: "folder", folder }, piece.token);
        else if (tags?.length) for (const tag of tags) add({ kind: "tag", tag }, piece.token);
        else add({ kind: "dates", label: piece.title, ...(after && { after }), ...(before && { before }) }, piece.token);
        break;
      }
      case "chat":
      case "report":
        add({ kind: piece.kind, id: piece.id, title: piece.title }, piece.token);
        break;
      case "document":
      case "picture":
        if (piece.path) add({ kind: "file", path: piece.path }, piece.token);
        else if (piece.kind === "picture") file.push(piece);
        else keep([piece]);
    }
  }
  endFile();
  return [...found.values()];
}

// ---- the notes that links cover ---------------------------------------------------

/** Notes that can always be read: the ones linked by hand, and what came with them. */
export function linkedPaths(attached: Attached[]): string[] {
  return [...new Set(attached.flatMap((a) => (a.kind === "note" ? [a.path] : [])))];
}

/** The limit "Only what I linked" puts on every tool. */
export function onlyLinked(attached: Attached[]): Filters {
  return { oneOf: [{ paths: linkedPaths(attached) }, ...groupsOf(attached.flatMap((a) => (a.kind === "group" ? [a.filters] : [])))] };
}

/** What a folder, a tag or a period stands for, or null for anything else. */
export function filtersFor(link: Link): Filters | null {
  if (link.kind === "folder") return { folder: link.folder };
  if (link.kind === "tag") return { tags: [link.tag] };
  if (link.kind === "dates") return { ...(link.after && { after: link.after }), ...(link.before && { before: link.before }) };
  return null;
}

/** Folders and tags, each within the linked period. A period alone is a group of its own. */
function groupsOf(all: Filters[]): Filters[] {
  const isPeriod = (f: Filters) => !f.folder && !f.tags?.length;
  const periods = all.filter(isPeriod);
  const places = all.filter((f) => !isPeriod(f));
  if (!places.length || !periods.length) return all;
  return places.flatMap((place) => periods.map(({ after, before }) => ({ ...place, ...(after && { after }), ...(before && { before }) })));
}

/** Every note the links cover, for Thorough mode. Pictures, files, chats and reports have none. */
export async function notesFor(links: Linked[], engine: Engine, idx: NoteIndex | null): Promise<string[]> {
  const byHand = links.flatMap(({ link }) => (link.kind === "note" || link.kind === "lines" ? [link] : []));
  const linked = new Set(byHand.map((l) => l.path));
  const paths = new Set<string>();
  for (const link of byHand) {
    paths.add(link.path);
    if (link.kind !== "note" || !link.more) continue;
    // one that can't be read stays in the list, where the review says so
    const part = await readPart(engine, link).catch(() => null);
    const along = part ? notesIn(part.pages.join(""), part.path, idx).filter((n) => !linked.has(n.path)) : [];
    for (const { path } of along.slice(0, MOST_ALONG)) paths.add(path);
  }
  const groups = groupsOf(links.flatMap(({ link }) => filtersFor(link) ?? []));
  if (groups.length) await allRead(engine);
  for (const filters of groups)
    for (let offset = 0, total = 1; offset < total; offset += 100) {
      const page = await engine.listNotes({ ...filters, sort: "path", limit: 100, offset });
      for (const n of page.notes) paths.add(n.path);
      total = page.total;
    }
  return [...paths];
}

// ---- what a note links to -----------------------------------------------------------

const MENTION = /(!?)(?:\[\[([^[\]\n]+)\]\]|\[[^[\]\n]{0,500}\]\(\s*(?:<([^<>\n]{1,500})>|((?:[^()<>\s]|\([^()\s]{0,200}\)){1,500}))(?:\s+"[^"\n]*")?\s*\))/g;

function mentionsIn(text: string): { inner: string; embedded: boolean }[] {
  const lines = text.split("\n");
  const code = codeIn(lines);
  const plain = lines.map((line, i) => (code[i] ? "" : line.replace(/`[^`]*`/g, " "))).join("\n");
  return [...plain.matchAll(MENTION)].flatMap(([, sign, wiki, quoted, address]) => {
    const target = wiki ?? decoded(quoted ?? address);
    return !wiki && /^[a-z][a-z\d+.-]*:/i.test(target) ? [] : [{ inner: target, embedded: sign === "!" }];
  });
}

function decoded(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const isWhole = (l: NoteLink) => !l.heading && !l.block;
/** Whether what `a` links to has all of what `b` links to. */
export const covers = (a: NoteLink, b: NoteLink) => a.path === b.path && (isWhole(a) || keyOf(a) === keyOf(b));

/** The other notes a note links to or embeds, or parts of them, each once. */
export function notesIn(text: string, from: string, idx: NoteIndex | null): NoteLink[] {
  const found = mentionsIn(text).flatMap(({ inner }) => readName(inner, (name) => noteFor(name, idx, from)) ?? []);
  return found.filter((link, i) => link.path !== from && !found.some((other, j) => i !== j && covers(other, link) && (j < i || !covers(link, other))));
}

/** The pictures and PDFs a note embeds, by the name it uses for them. */
export function embeddedIn(text: string): string[] {
  const isFile = (name: string) => isPicture(name) || isPdf(name);
  const names = mentionsIn(text).flatMap(({ inner, embedded }) => {
    const name = inner.split("|")[0].replace(/\\$/, "").trim();
    // "scan.pdf#page=3"
    return embedded ? [name, name.replace(/#[^#]*$/, "")].filter(isFile).slice(0, 1) : [];
  });
  return [...new Set(names)];
}

// ---- the text of a note, or of a part of it --------------------------------------------

export interface Part {
  path: string;
  /** Cut where the engine cuts them, so that the model can go on with the next one. */
  pages: string[];
  /** How many there are, when reading stopped before the end. */
  of: number;
  modifiedAt: string;
  heading?: string;
  block?: string;
  startLine?: number;
  endLine?: number;
}

/** Reads what a link names, until there are at least `enough` tokens. */
export async function readPart(engine: Engine, link: NoteLink, enough = Infinity, signal?: AbortSignal): Promise<Part> {
  const { path, heading, block } = link;
  if (block) {
    const note = await readPages(engine, path, undefined, Infinity, signal);
    const { text, startLine, endLine } = blockIn(note.pages.join(""), block) ?? noBlock(note.path, block);
    return { ...note, pages: [text], of: 1, block, startLine, endLine };
  }
  if (!heading) return readPages(engine, path, undefined, enough, signal);
  try {
    return { ...(await readPages(engine, path, heading, enough, signal)), heading };
  } catch (err) {
    signal?.throwIfAborted();
    // links leave out some signs that headings can have, and the headings in between
    const note = await readPages(engine, path, undefined, Infinity, signal).catch(() => null);
    const real = note && headingLike(note.pages.join(""), heading);
    if (!real) throw err;
    return { ...(await readPages(engine, path, real, enough, signal)), heading: real };
  }
}

const TRIES = 3;

async function readPages(engine: Engine, path: string, heading: string | undefined, enough: number, signal?: AbortSignal): Promise<Part> {
  for (let tries = 1; ; tries++) {
    signal?.throwIfAborted();
    const first = await engine.readNote(path, { heading });
    const pages = [cleanText(first.content)];
    let size = countTokens(pages[0]);
    let changed = false;
    while (pages.length < first.pages && size < enough && !changed) {
      signal?.throwIfAborted();
      const next = await engine.readNote(path, { heading, page: pages.length + 1 });
      pages.push(cleanText(next.content));
      size += countTokens(pages.at(-1)!);
      changed = next.modifiedAt !== first.modifiedAt;
    }
    // half of the old text and half of the new would be neither
    if (!changed || tries === TRIES) return { path: first.path, pages, of: first.pages, modifiedAt: first.modifiedAt };
  }
}

/** The heading a link means, although it isn't written quite the same. */
function headingLike(text: string, wanted: string): string | null {
  const read = readHeading(text, wanted);
  if (!("headings" in read)) return wanted;
  const plain = (s: string) => fold(s).replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim() || fold(s);
  const steps = wanted.split(" > ").map(plain);
  const ends = (trail: string) => {
    const own = trail.split(" > ").map(plain);
    // each of them, in this order, and the last one at the end
    let at = -1;
    return own.at(-1) === steps.at(-1) && steps.every((step) => (at = own.indexOf(step, at + 1)) >= 0);
  };
  return read.headings.find(ends) ?? null;
}

const noBlock = (path: string, id: string): never => {
  throw new Error(`"${path}" has no block "^${id}". It may have been changed or removed.`);
};

const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s/;
const QUOTE = /^\s*>/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

/** The paragraph, list item or table that ends with "^id", without that mark. */
export function blockIn(text: string, id: string): { text: string; startLine: number; endLine: number } | null {
  const lines = text.split("\n");
  const code = codeIn(lines);
  const mark = new RegExp(`(?:^|\\s)\\^${id.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")}\\s*$`, "i");
  const at = lines.findIndex((line, i) => !code[i] && mark.test(line));
  if (at < 0) return null;
  lines[at] = lines[at].replace(mark, "");
  const isAlone = !lines[at].trim();
  let end = at;
  // alone on its line, it names all of what is above it
  if (isAlone) while (end >= 0 && !lines[end].trim()) end--;
  if (end < 0) return null;

  let start = end;
  if (code[end]) while (code[start - 1]) start--;
  else {
    const goesOn = (i: number) => i > 0 && !HEADING.test(lines[i]) && (isAlone || !ITEM.test(lines[i]));
    const isEdge = (line: string) => !line.trim() || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) !== QUOTE.test(lines[end]);
    const belongs = (i: number) => !code[i] && !isEdge(lines[i]);
    while (goesOn(start) && belongs(start - 1)) start--;
    // with the items below it
    const indent = isAlone ? undefined : ITEM.exec(lines[start])?.[1].length;
    if (indent !== undefined) while (/^\s*/.exec(lines[end + 1] ?? "")![0].length > indent && lines[end + 1].trim()) end++;
  }
  return { text: lines.slice(start, end + 1).join("\n").trimEnd(), startLine: start + 1, endLine: end + 1 };
}

/** Which lines are part of a code block. */
function codeIn(lines: string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const [, mark, rest] = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (mark?.startsWith(fence) && !rest.trim()) fence = null;
      return true;
    }
    if (mark && !(mark[0] === "`" && rest.includes("`"))) fence = mark;
    return fence !== null;
  });
}
