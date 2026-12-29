/** What a question can point at, and what is sent for it. Only shapes, no code. */

import type { Filters } from "../engine/protocol";

/** Something named in the message box. Nothing has been read yet. */
export type Link =
  /** A note, one heading of it ("Project > Decisions" or just "Decisions"), or one block ("^id" without the "^"). `more` adds the notes and pictures it links to or embeds. */
  | { kind: "note"; path: string; heading?: string; block?: string; more?: boolean }
  /** Text selected in a note. Lines are 1-based and inclusive. */
  | { kind: "lines"; path: string; startLine: number; endLine: number; text: string; elsewhere?: true; was?: string }
  | { kind: "folder"; folder: string }
  /** Without "#". */
  | { kind: "tag"; tag: string }
  /** Inclusive days, YYYY-MM-DD. */
  | { kind: "dates"; label: string; after?: string; before?: string }
  | { kind: "chat"; id: string; title: string }
  | { kind: "report"; id: string; title: string }
  /** A picture or PDF in the vault. */
  | { kind: "file"; path: string }
  /** A file from outside the vault. `id` is random. */
  | { kind: "dropped"; id: string; file: File }
  /** From a question that is being edited, when there is nothing to read again. */
  | { kind: "kept"; id: string; attached: Attached[] };

/** A link in the message box. */
export interface Linked {
  /** The same for two links to the same thing. */
  key: string;
  link: Link;
  /** The exact text in the box that stands for it. Missing for what is only in the row above the box. */
  token?: string;
}

interface Piece {
  /** What the person sees, such as "Roadmap" or "photo.jpg". */
  title: string;
  /** Roughly. */
  tokens: number;
  token?: string;
  /** Why this isn't all of it, written for the person. */
  cut?: string;
}

/** A note, or a part of one. */
export interface AttachedNote extends Piece {
  kind: "note";
  path: string;
  heading?: string;
  block?: string;
  startLine?: number;
  endLine?: number;
  text: string;
  /** Set when only the first pages are here. The model reads on from `page + 1`. */
  page?: number;
  pages?: number;
  modifiedAt?: string;
  /** The linked note that led to this one. */
  via?: string;
  /** Its own links were added as well. */
  more?: boolean;
  /** Selected in another vault than the one that was open. */
  elsewhere?: true;
  was?: Was;
}

/** Stands for what lib/keep.ts took out: a fingerprint of the text, or of the picture. Missing when it is here. */
type Was = string;

/** A folder, a tag or a period. Tells the model where to look, and holds no text. */
export interface AttachedGroup extends Piece {
  kind: "group";
  filters: Filters;
  notes: number;
}

/** An earlier chat or a report. */
export interface AttachedRecord extends Piece {
  kind: "chat" | "report";
  id: string;
  text: string;
  /** The notes it says something about, for when one of their folders is left out later. */
  paths?: string[];
  /** About another vault than the one that was open. */
  elsewhere?: true;
}

/** The text of a file: a dropped text file, or a PDF. `path` when it is in the vault. */
export interface AttachedDocument extends Piece {
  kind: "document";
  path?: string;
  text: string;
  pages?: number;
  via?: string;
  was?: Was;
}

export interface AttachedPicture extends Piece {
  kind: "picture";
  path?: string;
  /** Always "data:image/jpeg;base64,…" when made here. Missing in a saved chat, and when it can't be put back. */
  url?: string;
  width: number;
  height: number;
  /** For a page of a scanned PDF. */
  page?: number;
  via?: string;
  /** For a file in the vault: the fingerprint of the file itself. */
  source?: string;
  was?: Was;
}

export type Attached = AttachedNote | AttachedGroup | AttachedRecord | AttachedDocument | AttachedPicture;

/** How a question's attached pieces are kept in a message. */
export const ATTACHED = "data-attached";
export interface AttachedPart {
  type: typeof ATTACHED;
  data: Attached;
}

export type AnswerFormat = "short" | "table" | "timeline" | "checklist" | "detailed";

/** A question, ready to be sent. */
export interface Outgoing {
  text: string;
  attached?: Attached[];
  /** Only use what is attached. */
  only?: boolean;
  /** Missing means the model decides. */
  format?: AnswerFormat;
  /** The assistant may search the web for it. */
  web?: boolean;
  /** The question this one takes the place of. Everything after it goes too. */
  replaces?: string;
  /** What sending it is expected to take. */
  estimate?: QuestionMeta["estimate"];
}

/** Kept with every question, next to `createdAt` and `filters`. */
export interface QuestionMeta {
  createdAt: string;
  filters?: Filters;
  only?: boolean;
  format?: AnswerFormat;
  /** The assistant could search the web for it. */
  web?: boolean;
  /** Asked in Thorough, so the next message holds the plan or the report. */
  thorough?: boolean;
  /** What was linked to a thorough question. Other questions keep the pieces themselves. */
  links?: Linked[];
  /** Whose notes are attached. */
  vaultId?: string;
  /** What sending it was expected to take, shown until the real numbers are there. */
  estimate?: { tokens: number; cost: number | null };
  /** What was spent on it without getting an answer. Those that came have their own cost. */
  lost?: { tokens: number; cost: number };
}
