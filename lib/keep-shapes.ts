/**
 * What may be saved of a message, field by field. Whatever has no name here
 * isn't saved, so something new has to be decided about first. Most tables are
 * checked against the types, and the tools against the agent's in tests/keep.test.ts.
 */

import type { Attached, AttachedDocument, AttachedGroup, AttachedNote, AttachedPicture, AttachedRecord, Link, QuestionMeta } from "./attach/types";
import { LOST_ACCESS } from "./engine/errors";
import { withoutUnread } from "./engine/first-reading";
import { NO_NOTES } from "./engine/none";
import type { Filters, MessageMeta, NotePlace } from "./engine/protocol";
import { fingerprintOf, isFingerprint } from "./fingerprint";
import type { Thorough } from "./thorough";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Takes the place of what isn't saved. app/lib/seen-text.ts knows how it starts. */
export const NOT_KEPT = "[Result removed: askvault doesn't save the text of notes. Read the note again if you need it.]";
/** The same for what comes from the memory, which is saved locked and nowhere else. */
const MEMORY_SHUT = "The memory is locked or switched off right now.";
export const NOT_KEPT_MEMORY = "[Result removed: what is in the memory isn't saved with a chat. Look again if you need it.]";

/** What is saved of a value, or undefined for nothing. */
export type Copy = (value: unknown) => unknown;
type Fields = Record<string, Copy>;

const text: Copy = (v) => (typeof v === "string" ? v : undefined);
const number: Copy = (v) => (typeof v === "number" ? v : undefined);
const flag: Copy = (v) => (typeof v === "boolean" ? v : undefined);
const memoryId: Copy = (v) => (typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : undefined);
const fingerprint: Copy = (v) => (isFingerprint(v) ? v : undefined);
/** Words that come from a note, but help to show the result. They aren't saved, and the field stays. */
const emptied: Copy = (v) => (typeof v === "string" ? "" : undefined);
/** The text of a note. It is replaced, with its fingerprint next to it as `was`. */
const note: Copy = () => undefined;
const never: Copy = () => undefined;
const orNull = (copy: Copy): Copy => (v) => (v === null ? null : copy(v));
const either = (...ways: Copy[]): Copy => (v) => ways.reduce<unknown>((found, way) => (found === undefined ? way(v) : found), undefined);
const list = (one: Copy): Copy => (v) => (Array.isArray(v) ? v.map(one).filter((x) => x !== undefined) : undefined);

/** Undefined for something else than an object, or when one of `needs` is missing. */
const object = (fields: Fields, needs: string[] = []): Copy => (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const copy: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    const way = Object.hasOwn(fields, key) ? fields[key] : never;
    if (way === note) Object.assign(copy, replaced(key, v, (value as { was?: unknown }).was));
    else {
      const kept = way(v);
      if (kept !== undefined) copy[key] = kept;
    }
  }
  return needs.every((key) => key in copy) ? copy : undefined;
};

function replaced(key: string, words: unknown, was: unknown): Record<string, unknown> {
  if (typeof words !== "string") return {};
  if (!words) return { [key]: "" };
  if (words === NOT_KEPT) return { [key]: NOT_KEPT, ...(isFingerprint(was) && { was }) };
  return { [key]: NOT_KEPT, was: fingerprintOf(words) };
}

const filters: Copy = (v) =>
  object({ folder: text, tags: list(text), after: text, before: text, paths: list(text), oneOf: list(filters) } satisfies Record<keyof Filters, Copy>)(v);

// ---- tools ------------------------------------------------------------------

/** Where the text of a note is missing: in which field of what, and where it was. */
export interface Gap {
  holder: any;
  field: string;
  place: Omit<NotePlace, "was">;
}

export interface KeptTool {
  /** What the model asked for. These are its own words. */
  input: Copy;
  /** Undefined for a result that looks like nothing this tool returns. */
  output: Copy;
  error: Copy;
  /** Every place in a saved result that can have lost its text. */
  gaps?: (output: any, input: any) => Gap[];
}

const place = (fields: Fields = {}) => object({ path: text, ...fields }, ["path"]);
const limits = { folder: text, tags: list(text), after: text, before: text };
const all = (value: any): any[] => (Array.isArray(value) ? value : []);

const QUOTED = String.raw`"[^"\n]{0,400}"`;
/** What the engine says when it couldn't do something, as far as it only names what it was asked for. */
const HARMLESS = [
  String.raw`Stopped before it finished\.`,
  String.raw`There is no note at ${QUOTED}\. It may have been moved or deleted\.`,
  String.raw`There is no note ${QUOTED} among those the user limited this chat to\. Tell them if they need it\.`,
  String.raw`${QUOTED} is in a folder that is left out of askvault\.`,
  String.raw`${QUOTED} isn't a path inside your vault\.`,
  String.raw`${QUOTED} isn't a Markdown note\. askvault only reads \.md files\.`,
  String.raw`${QUOTED} isn't a date askvault understands\. Use YYYY-MM-DD\.`,
  String.raw`The search engine was closed\.`,
].map((sentence) => new RegExp(`^${sentence}$`));
const isHarmless = (v: string) => v === NO_NOTES || v === LOST_ACCESS || HARMLESS.some((sentence) => sentence.test(v));
/** This one goes on with the headings of the note. */
const NO_HEADING = new RegExp(`^${QUOTED} has no heading ${QUOTED}\\.`);

const noteError: Copy = (v) => {
  if (typeof v !== "string") return undefined;
  const why = withoutUnread(v);
  return isHarmless(why) ? why : (NO_HEADING.exec(why)?.[0] ?? NOT_KEPT);
};

/** Every tool the assistant has, or had in earlier versions. */
export const TOOLS: Record<string, KeptTool> = {
  search_notes: {
    input: object({ query: text, ...limits, limit: number }),
    output: list(place({ heading: emptied, startLine: number, endLine: number, text: note, score: number, via: list(text) })),
    error: noteError,
    gaps: (hits) => all(hits).map((h) => ({ holder: h, field: "text", place: { path: h?.path, startLine: h?.startLine, endLine: h?.endLine } })),
  },
  find_exact: {
    input: object({ text, query: text, ...limits }),
    output: object({ matches: number, notes: number, hits: list(place({ line: number, text: note })) }, ["matches", "notes", "hits"]),
    error: noteError,
    gaps: (found) => all(found?.hits).map((h) => ({ holder: h, field: "text", place: { path: h?.path, startLine: h?.line, endLine: h?.line } })),
  },
  read_note: {
    input: object({ path: text, heading: text, page: number }),
    output: place({ content: note, page: number, pages: number, modifiedAt: text, truncated: flag, outdated: text }),
    error: noteError,
    gaps: (page, input) => [{ holder: page, field: "content", place: { path: page?.path, heading: input?.heading, page: page?.page } }],
  },
  search_vault: {
    input: object({ query: text, ...limits, limit: number }),
    output: list(place({ matches: list(object({ line: number, text: note })) })),
    error: noteError,
    gaps: (hits) => all(hits).flatMap((h) => all(h?.matches).map((m) => ({ holder: m, field: "text", place: { path: h.path, startLine: m?.line, endLine: m?.line } }))),
  },
  // names of notes, which the answers have as well
  list_notes: {
    input: object({ ...limits, sort: text, limit: number, offset: number }),
    output: either(
      list(either(text, place({ title: text, date: text, modifiedAt: text, sizeKB: number, tags: list(text) }))),
      object({ total: number, notes: list(place({ title: text, date: text, modifiedAt: text, sizeKB: number, tags: list(text) })) }, ["total", "notes"]),
    ),
    error: noteError,
  },
  related_notes: { input: object({ path: text }), output: list(place({ title: text, why: text })), error: noteError },
  // nothing in these is from a note
  search_web: {
    input: object({ query: text }),
    output: object(
      { searched: text, pages: list(object({ title: text, url: text, text }, ["title", "url", "text"])), summary: text, cost: orNull(number), left: number, limit: number },
      ["searched", "pages"],
    ),
    error: text,
  },
  about_askvault: { input: object({}), output: (v) => v, error: text },
  // it can hold anything a note says
  look_in_memory: { input: object({ query: text }), output: () => NOT_KEPT_MEMORY, error: (v) => (v === MEMORY_SHUT ? v : NOT_KEPT_MEMORY) },
  // the person asked for this in so many words, or it is about the chat itself
  remember: { input: object({ what: text }), output: object({ changed: list(text), note: text }, ["changed"]), error: text },
  suggest_thorough: { input: object({ question: text, why: text, ...limits }), output: object({ shown: flag, notes: number, filters, why: text }, ["shown"]), error: text },
  ask_back: { input: object({ question: text, choices: list(text) }), output: object({ asked: flag, why: text }, ["asked"]), error: text },
};

// ---- what is attached to a question -------------------------------------------

const piece = { kind: text, title: text, tokens: number, token: text, cut: text };
const record = object({ ...piece, id: text, text, paths: list(text), elsewhere: flag } satisfies Record<keyof AttachedRecord, Copy>);
const documentWith = (words: Copy) => object({ ...piece, path: text, text: words, pages: number, via: text, was: never } satisfies Record<keyof AttachedDocument, Copy>);

/** `url` and `was` of a picture are decided in lib/keep.ts. */
export const PIECES = {
  note: object({
    ...piece, path: text, heading: text, block: text, startLine: number, endLine: number, text: note, page: number, pages: number,
    modifiedAt: text, via: text, more: flag, elsewhere: flag, was: never,
  } satisfies Record<keyof AttachedNote, Copy>),
  group: object({ ...piece, filters, notes: number } satisfies Record<keyof AttachedGroup, Copy>),
  // what was asked and answered, and what a report says, are saved as they are
  chat: record,
  report: record,
  document: (v) => (isInVault(v as AttachedDocument) ? documentWith(note) : documentWith(text))(v),
  picture: object({ ...piece, path: text, url: never, width: number, height: number, page: number, via: text, source: fingerprint, was: never } satisfies Record<keyof AttachedPicture, Copy>),
} satisfies Record<Attached["kind"], Copy>;

export const isInVault = (piece: { path?: string; via?: string }): boolean => piece.path !== undefined || piece.via !== undefined;

// ---- the rest of a message ----------------------------------------------------

type LinkOf<K extends Link["kind"]> = Record<keyof Extract<Link, { kind: K }>, Copy>;

/** What a thorough question can link to. */
export const LINKS = {
  note: object({ kind: text, path: text, heading: text, block: text, more: flag } satisfies LinkOf<"note">),
  lines: object({ kind: text, path: text, startLine: number, endLine: number, text: note, elsewhere: flag, was: never } satisfies LinkOf<"lines">),
  folder: object({ kind: text, folder: text } satisfies LinkOf<"folder">),
  tag: object({ kind: text, tag: text } satisfies LinkOf<"tag">),
  dates: object({ kind: text, label: text, after: text, before: text } satisfies LinkOf<"dates">),
  chat: never,
  report: never,
  file: never,
  dropped: never,
  kept: never,
} satisfies Record<Link["kind"], Copy>;

export const thorough = object(
  { scope: object({ kind: text, filters, paths: list(text) }, ["kind"]), linked: list(text), on: list(text), off: list(text), limits: filters, report: text } satisfies Record<keyof Thorough, Copy>,
  ["scope"],
);

const cost = orNull(number);
const usage = {
  input: number, output: number, cost, cached: number, web: number, sent: object({ tokens: number, cost }), requests: number, inputCost: cost, webCost: number,
} satisfies Record<keyof NonNullable<MessageMeta["usage"]>, Copy>;

/** `link` copies one link. It needs a new key, which lib/keep.ts knows about. */
export const metadataWith = (link: Copy) =>
  object({
    createdAt: text, model: text, vaultId: text, recalled: list(memoryId), effort: text, cut: text, usage: object(usage), filters, only: flag, format: text, web: flag, thorough: flag,
    links: list(link), estimate: object({ tokens: number, cost }), lost: object({ tokens: number, cost: number }),
  } satisfies Record<keyof (MessageMeta & QuestionMeta), Copy>);
