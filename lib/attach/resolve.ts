/** Reads what the links name, and makes it fit. */

import { count, fileName } from "@/app/lib/format";
import type { NoteIndex } from "@/app/lib/note-index";
import { seenIn } from "@/app/lib/seen-text";
import type { Report } from "../analysis/types";
import type { StoredChat } from "../chats";
import { fold } from "../engine/filters";
import { allRead } from "../engine/first-reading";
import { cleanText, countTokens, fitting } from "../engine/parse";
import type { Engine, MessageMeta } from "../engine/protocol";
import { fingerprintOf } from "../fingerprint";
import { namesFolder } from "../history";
import { NOT_KEPT } from "../keep-shapes";
import { reportsIn, withReports } from "../thorough";
import { isLeftOut, isMarkdown } from "../vault-browser";
import type { VaultFiles } from "../vault-files";
import { contentsOf, sourceOf, type InVault } from "./contents";
import { isPdf } from "./documents";
import { MOST_PICTURES } from "./dropped";
import { covers, embeddedIn, filtersFor, MOST_ALONG, notesIn, readPart, type NoteLink } from "./links";
import { attachedIn } from "./send";
import type { Attached, AttachedNote, AttachedRecord, Link, Linked } from "./types";

export interface ReadFrom {
  engine: Engine;
  files: VaultFiles;
  idx: NoteIndex | null;
  getChat: (id: string) => Promise<StoredChat | null>;
  getReport: (id: string) => Promise<Report | null>;
  /** The model can look at pictures. */
  sees: boolean;
  /** Tokens all pieces together may take. */
  room: number;
  /** Folders whose notes can't be sent, also not in an earlier chat or a report. */
  leftOut?: string[];
  /** The same for every vault, since a chat or a report can be about another one. */
  leftOutAnywhere?: string[];
  /** The open vault. */
  vaultId?: string;
}

/** What became of one link. */
export interface Read {
  key: string;
  attached: Attached[];
  /** Why it can't be sent, written for the person. */
  problem?: string;
  /** Set when some of what this note links to stays behind, written for the person. */
  behind?: string;
}

/** Pictures that come along with a note, for all notes together. */
const PICTURES_ALONG = 4;
/** Less than this many tokens of a text isn't worth sending. */
const LEAST = 200;
/** What a folder, a tag or a period takes, and a picture for a model that can't look at it. */
const SENTENCE = 20;

/** One result per link, in the same order. */
export async function readLinks(links: Linked[], from: ReadFrom, signal?: AbortSignal): Promise<Read[]> {
  const opened = await Promise.all(links.map((l) => open(l, from, signal)));
  signal?.throwIfAborted();
  const fitted = fit(opened.flatMap((o) => o.wholes), from.room, MOST_PICTURES, from.sees);
  const reads = links.map(({ key }, i): Read => ({ key, ...outcome(opened[i], fitted) }));
  const parents = reads.filter((read, i) => {
    const { link } = links[i];
    return link.kind === "note" && link.more && read.attached.length > 0;
  });
  if (parents.length) await bringAlong(parents, reads, fitted, from, signal);
  return reads;
}

// ---- opening ------------------------------------------------------------------

/** A piece with all of its text, before anything is cut. */
interface Whole {
  piece: Attached;
  /** The pages of a note that were read, out of `of`. For a scanned PDF only `of`. */
  pages?: string[];
  of?: number;
  /** What was said in a chat, oldest first. */
  turns?: string[];
}

interface Opened {
  wholes: Whole[];
  problem?: string;
}

/** Never throws for a link that can't be read, only when it was called off. */
async function open(linked: Linked, from: ReadFrom, signal?: AbortSignal): Promise<Opened> {
  try {
    signal?.throwIfAborted();
    const wholes = await wholesOf(linked.link, from, signal);
    const { token } = linked;
    return { wholes: token ? wholes.map((w) => ({ ...w, piece: { ...w.piece, token } })) : wholes };
  } catch (err) {
    signal?.throwIfAborted();
    return { wholes: [], problem: (err instanceof Error && err.message) || "This couldn't be read. Remove it and try again." };
  }
}

async function wholesOf(link: Link, from: ReadFrom, signal?: AbortSignal): Promise<Whole[]> {
  switch (link.kind) {
    case "note": {
      const { path, pages, of, modifiedAt, ...place } = await readPart(from.engine, link, from.room, signal);
      const text = pages.join("");
      const piece: AttachedNote = { kind: "note", title: fileName(path), tokens: countTokens(text), path, ...place, text, modifiedAt, ...(link.more && { more: true }) };
      return [{ piece, pages, of }];
    }
    case "lines": {
      // the engine refuses a note whose folder was left out since
      const { path, modifiedAt } = await from.engine.readNote(link.path);
      const { startLine, endLine, elsewhere, was } = link;
      const [text] = link.text !== NOT_KEPT ? [link.text] : was && !elsewhere ? await from.engine.recall([{ path, startLine, endLine, was }]) : [null];
      if (text === null) throw new Error(`What you selected in "${fileName(link.path)}" has changed since. Select it again.`);
      if (elsewhere && isLeftOut(link.path, from.leftOutAnywhere ?? [])) throw new Error(`What you selected in "${fileName(link.path)}" is from a folder you have left out, so it can't be sent.`);
      return [{ piece: { kind: "note", title: fileName(path), tokens: countTokens(text), path, startLine, endLine, text, modifiedAt, ...(elsewhere && { elsewhere }) } }];
    }
    case "folder":
    case "tag":
    case "dates": {
      const filters = filtersFor(link)!;
      await allRead(from.engine, signal);
      const { total } = await from.engine.listNotes({ ...filters, limit: 1 });
      if (!total && link.kind === "folder") throw new Error(`There are no notes in the folder "${link.folder}" any more. It may have been moved, renamed or left out.`);
      if (!total && link.kind === "tag") throw new Error(`No note has the tag #${link.tag} any more.`);
      const title = link.kind === "folder" ? link.folder : link.kind === "tag" ? `#${link.tag}` : link.label;
      return [{ piece: { kind: "group", title, tokens: SENTENCE, filters, notes: total } }];
    }
    case "chat": {
      const chat = await from.getChat(link.id);
      if (!chat) throw new Error(`The chat "${link.title}" is gone. It was deleted, here or on another device.`);
      const { elsewhere, ...whole } = await transcript(chat, from);
      return [{ ...whole, piece: placed(whole.piece as AttachedRecord, !elsewhere && isChatHere(chat, from.vaultId), from) }];
    }
    case "report": {
      const report = await from.getReport(link.id);
      if (!report) throw new Error(`The report "${link.title}" is gone. It was deleted, here or on another device.`);
      if (!report.markdown.trim()) throw new Error(`The report "${report.title}" isn't finished, so there is nothing to send yet.`);
      const paths = report.notes.flatMap((n) => (n.findings.length ? [n.path] : []));
      const piece = record("report", report, `Question: ${report.question}\n\n${report.markdown.trim()}`, paths);
      return [{ piece: placed(piece, report.vaultId === from.vaultId, from) }];
    }
    case "file": {
      return openFile(await from.files.open(link.path), fileNameIn(link.path), from.sees, { files: from.files, path: link.path });
    }
    case "dropped": {
      const known = await inVault(link.file, from);
      if (known) return wholesOf(known, from, signal);
      return openFile(link.file, link.file.name || "File without a name", from.sees);
    }
    case "kept":
      return link.attached.map((piece) => ({ piece }));
  }
}

const fileNameIn = (path: string) => path.split("/").at(-1)!;

function record(kind: "chat" | "report", { id, title }: { id: string; title: string }, text: string, paths: string[]): AttachedRecord {
  return { kind, id, title, tokens: countTokens(text), text, paths };
}

/** Marked when it is about another vault, whose folders left out later count as well. */
function placed(piece: AttachedRecord, here: boolean, from: ReadFrom): AttachedRecord {
  refuseLeftOut(piece, here ? from.leftOut : [...(from.leftOut ?? []), ...(from.leftOutAnywhere ?? [])]);
  return here ? piece : { ...piece, elsewhere: true };
}

/** A question only says which vault it is about when it has something linked. */
const isChatHere = ({ messages }: StoredChat, vaultId?: string) =>
  messages
    .filter((m) => m?.parts?.every?.((p) => typeof p?.type === "string"))
    .filter((m) => m.role === "assistant" || attachedIn(m).length)
    .every((m) => (m.metadata as MessageMeta | undefined)?.vaultId === vaultId && !attachedIn(m).some((p) => p && "elsewhere" in p && p.elsewhere));

/** lib/history.ts would hold these back while sending, by the same rule. Here the person gets to know. */
function refuseLeftOut({ kind, title, text, paths = [] }: AttachedRecord, leftOut: string[] = []): void {
  if (paths.some((p) => isLeftOut(p, leftOut)) || namesFolder(text, leftOut))
    throw new Error(`The ${kind} "${title}" is about notes in a folder you have left out, so it can't be sent.`);
}

/** What was asked and answered, reports included, without what the tools returned. */
async function transcript(chat: StoredChat, from: ReadFrom): Promise<Whole & { elsewhere: boolean }> {
  // imports weren't always checked
  const sound = chat.messages.filter((m) => m?.parts?.every?.((p) => typeof p?.type === "string"));
  const reports = new Map(await Promise.all(reportsIn(sound).map(async (id) => [id, await from.getReport(id)] as const)));
  const messages = withReports(sound, (id) => reports.get(id), { vaultId: from.vaultId ?? "", room: Infinity });
  const turns = messages.flatMap((m) => {
    const said = m.parts.flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text.trim()] : [])).join("\n\n");
    return said && m.role !== "system" ? [`${m.role === "user" ? "Question" : "Answer"}: ${said}`] : [];
  });
  if (!turns.length) throw new Error(`There is nothing in the chat "${chat.title}" yet.`);
  const text = turns.join("\n\n");
  // a report doesn't name every note it quotes, and says itself which those are
  const quoted = new Set(messages.filter((m, i) => m !== sound[i]).flatMap((m) => seenIn(m).paths));
  const paths = [...new Set(messages.flatMap((m) => seenIn(m).paths))].filter((path) => quoted.has(path) || text.includes(path));
  // a report can be from another vault than its question
  const elsewhere = messages.some((m) => m.parts.some((p) => p.type === "text" && p.providerMetadata?.askvault?.elsewhere));
  return { piece: record("chat", chat, text, paths), turns, elsewhere };
}

const SAME_NAME = 5;

/** A file from the open vault that was dropped by hand. It goes the way of any other note or file, so its text isn't saved with the chat. */
async function inVault(file: File, { engine, files, idx }: ReadFrom): Promise<Link | null> {
  try {
    if (!isMarkdown(file.name)) {
      const found = await files.find(file.name);
      if (!found) return null;
      const there = await files.open(found.path);
      const isSame = there.size === file.size && (await sourceOf(there, { files, path: found.path })) === (await sourceOf(file));
      return isSame ? { kind: "file", path: found.path } : null;
    }
    const paths = [...new Set(idx?.byName.values())].filter((path) => fold(fileNameIn(path)) === fold(file.name)).slice(0, SAME_NAME);
    const was = paths.length ? fingerprintOf(cleanText(await file.text())) : "";
    const texts = await engine.recall(paths.map((path) => ({ path, was })));
    const at = texts.findIndex((text) => text !== null);
    return at < 0 ? null : { kind: "note", path: paths[at] };
  } catch {
    return null; // then it is a file like any other
  }
}

/** `at` when it is in the vault. */
async function openFile(file: File, title: string, sees: boolean, at?: InVault): Promise<Whole[]> {
  const { text, pages, pictures, cut } = await contentsOf(file, title, sees, at);
  const about = { title, ...(at && { path: at.path }) };
  if (text !== undefined) return [{ piece: { kind: "document", ...about, tokens: countTokens(text), text, ...(pages && { pages }), ...(cut && { cut }) } }];
  if (!pictures.length)
    throw new Error(`"${title}" has no text, only pictures of its pages.${sees ? " They couldn't be opened." : " Choose a model that can look at pictures to send them."}`);
  const source = at && { source: await sourceOf(file, at) };
  return pictures.map((p, i) => ({ piece: { kind: "picture", ...about, ...p, ...source, ...(i === 0 && cut && { cut }) }, ...(p.page && { of: pages }) }));
}

// ---- making it fit --------------------------------------------------------------

interface Fitted {
  /** What has no room at all is missing. */
  pieces: Map<Whole, Attached>;
  room: number; // what is left of it
  pictures: number; // how many more can go along
}

/** Small pieces whole, and an equal share for the others, who also get what the small ones don't need. */
function fit(all: Whole[], room: number, pictures: number, sees: boolean): Fitted {
  const costOf = (p: Attached) => (p.kind === "picture" && !sees ? SENTENCE : p.tokens);
  const sizeOf = ({ piece, pages, of = 0 }: Whole) => (pages && pages.length < of ? Number.MAX_SAFE_INTEGER : costOf(piece));
  const canCut = ({ piece }: Whole) => "text" in piece;

  // with too many of them, the first ones keep their place
  let left = room;
  const placed = all.filter((w) => {
    const least = canCut(w) ? Math.min(LEAST, sizeOf(w)) : sizeOf(w);
    const isPicture = w.piece.kind === "picture";
    if (least > left || (isPicture && !pictures)) return false;
    left -= least;
    if (isPicture) pictures--;
    return true;
  });

  left = room;
  const pieces = new Map<Whole, Attached>();
  placed.sort((a, b) => Number(canCut(a)) - Number(canCut(b)) || sizeOf(a) - sizeOf(b));
  placed.forEach((w, i) => {
    const share = Math.floor(left / (placed.length - i));
    const piece = canCut(w) && sizeOf(w) > share ? shortened(w, share) : w.piece;
    left -= costOf(piece);
    pieces.set(w, piece);
  });
  return { pieces, room: left, pictures };
}

/** What a link gives in the end. */
function outcome({ wholes, problem }: Opened, { pieces, pictures }: Fitted): Omit<Read, "key"> {
  if (problem) return { attached: [], problem };
  const missing = wholes.findIndex((w) => !pieces.has(w));
  const attached = (missing < 0 ? wholes : wholes.slice(0, missing)).map((w) => pieces.get(w)!);
  if (missing < 0) return { attached };
  const { piece, of } = wholes[missing];
  if (missing > 0 && piece.kind === "picture" && piece.page) {
    attached[0] = { ...attached[0], cut: `Only the first ${missing === 1 ? "page" : `${missing} pages`}${of ? ` of ${of}` : ""} can be sent.` };
    return { attached };
  }
  const why =
    piece.kind === "picture" && !pictures
      ? `"${piece.title}" is one too many. Only ${MOST_PICTURES} pictures can go with a question.`
      : `There is no room left for "${piece.title}". Remove something, or choose a model that can read more at once.`;
  return { attached: [], problem: why };
}

type WithText = Extract<Attached, { text: string }>;

function shortened({ piece, pages = [], of = 1, turns }: Whole, room: number): Attached {
  const whole = piece as WithText;
  const cutTo = (text: string, cut: string): Attached => ({ ...whole, text, tokens: countTokens(text), cut });
  if (turns) {
    const text = newestOf(turns, room);
    return cutTo(text, `Only the newest part is sent, ${howMuch(text, whole.tokens)}. The rest doesn't fit.`);
  }

  let fits = 0;
  for (let used = 0; fits < pages.length && (used += countTokens(pages[fits])) <= room; ) fits++;
  if (fits) {
    const shown = fits === 1 ? `page 1 of ${count(of)} is` : `pages 1 to ${count(fits)} of ${count(of)} are`;
    return { ...cutTo(pages.slice(0, fits).join(""), `Only ${shown} sent. The model can open the rest.`), page: fits, pages: of } as AttachedNote;
  }
  const text = startOf(whole.text, room);
  const all = pages.length ? (whole.tokens / pages.length) * of : whole.tokens;
  return cutTo(text, `Only the first part is sent, ${howMuch(text, all)}. ${whole.kind === "note" ? "The model can open the rest." : "The rest doesn't fit."}`);
}

const howMuch = (text: string, tokens: number) => `about ${Math.min(99, Math.max(1, Math.round((countTokens(text) / tokens) * 100)))}% of it`;

/** The last things said. When not even one fits whole, the start of it. */
function newestOf(turns: string[], room: number): string {
  let text = "";
  for (const turn of [...turns].reverse()) {
    const longer = text ? `${turn}\n\n${text}` : turn;
    if (countTokens(longer) > room) break;
    text = longer;
  }
  return text || startOf(turns.at(-1)!, room);
}

/** As much as fits, up to the end of a line, or of a word when the line is very long. */
function startOf(text: string, room: number): string {
  const end = fitting(text, room);
  if (end === text.length) return text;
  const start = text.slice(0, end + 1);
  const at = [start.lastIndexOf("\n"), start.lastIndexOf(" ")].find((i) => i > end / 4);
  // never half of an emoji
  return text.slice(0, at ?? (/[\uDC00-\uDFFF]/.test(text[end]) ? end - 1 : end)).trimEnd();
}

// ---- what a linked note links to -----------------------------------------------------

const isNote = (piece: Attached): piece is AttachedNote => piece.kind === "note";
/** A selection isn't all of a note, and nothing else covers it. */
const linkTo = ({ path, heading, block, startLine }: AttachedNote): NoteLink[] =>
  startLine && !block ? [] : [{ kind: "note", path, ...(heading && { heading }), ...(block && { block }) }];

/** Adds the notes, pictures and PDFs in the text of `parents`, in the room that what was linked by hand has left. */
async function bringAlong(parents: Read[], all: Read[], { room, pictures }: Fitted, from: ReadFrom, signal?: AbortSignal): Promise<void> {
  if (!from.idx) {
    for (const read of parents) read.behind = "Your notes are still being looked through, so what it links to can't be sent yet.";
    return;
  }
  const byHand = all.flatMap((r) => r.attached);
  const notes = byHand.filter(isNote).flatMap(linkTo);
  const files = new Set(byHand.flatMap((p) => (!isNote(p) && "path" in p && p.path ? [p.path] : [])));

  const found: { read: Read; opened: Opened[]; more: number; unseen: boolean }[] = [];
  for (const read of parents) {
    const parent = read.attached[0] as AttachedNote;
    const others = notesIn(parent.text, parent.path, from.idx).filter((n) => !notes.some((known) => covers(known, n)));
    const embedded: string[] = [];
    // the text of a PDF can be read by any model
    const names = embeddedIn(parent.text);
    const readable = from.sees ? names : names.filter(isPdf);
    for (const name of readable) {
      const file = await from.files.find(name, parent.path).catch(() => null);
      if (file && !files.has(file.path)) embedded.push(file.path);
      if (file) files.add(file.path);
    }
    const chosen = others.slice(0, MOST_ALONG);
    notes.push(...chosen);
    const links: Link[] = [...chosen, ...embedded.slice(0, PICTURES_ALONG).map((path) => ({ kind: "file" as const, path }))];
    const more = others.length + embedded.length - links.length;
    const opened = await Promise.all(links.map((link) => open({ key: "", link }, { ...from, room }, signal)));
    found.push({
      read,
      more,
      unseen: readable.length < names.length,
      opened: opened.map((o) => ({ ...o, wholes: o.wholes.map((w) => ({ ...w, piece: { ...w.piece, via: parent.path } as Attached })) })),
    });
  }
  signal?.throwIfAborted();

  const fitted = fit(found.flatMap((f) => f.opened.flatMap((o) => o.wholes)), room, Math.min(PICTURES_ALONG, pictures), from.sees);
  for (const { read, opened, more, unseen } of found) {
    const along = opened.map((o) => outcome(o, fitted).attached).filter((attached) => attached.length);
    read.attached.push(...along.flat());
    const total = opened.length + more;
    if (along.length === total) {
      if (unseen) read.behind = "The pictures in it aren't sent, because this model can't look at pictures.";
      continue;
    }
    // one of these isn't the person's mistake, so it doesn't stop the question
    if (along.length) read.behind = `Only ${along.length} of the ${count(total)} notes and files it links to can be sent.`;
    else read.behind = opened.every((o) => o.problem) ? "What it links to can't be read." : "There is no room left for what it links to.";
  }
}
