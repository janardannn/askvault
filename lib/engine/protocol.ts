/** The one interface between the app and the search engine. No code here, only shapes. */

import type { FolderSource } from "../folder";

export interface Filters {
  /** Vault-relative folder, including everything below it. */
  folder?: string;
  /** Notes must have all of these. Without "#". */
  tags?: string[];
  /** Inclusive YYYY-MM-DD, compared with the note's own date. */
  after?: string;
  before?: string;
  /** Exactly these notes. */
  paths?: string[];
  /** Notes that pass at least one of these as well. */
  oneOf?: Filters[];
}

/** One matching section of a note. Lines are 1-based and inclusive. */
export interface SectionHit {
  path: string;
  heading: string; // heading trail, "Project > Decisions"; "" above the first heading
  startLine: number;
  endLine: number;
  text: string;
  score: number;
  via: ("keyword" | "meaning")[];
}

export interface NoteMeta {
  path: string;
  title: string;
  /** Frontmatter date or created, else a date in the filename, else the last edit. YYYY-MM-DD. */
  date: string;
  modifiedAt: string; // ISO
  sizeKB: number;
  tags: string[];
}

export interface NoteList {
  total: number; // before limit and offset
  notes: NoteMeta[];
}

export interface ListQuery extends Filters {
  sort?: "date" | "modified" | "size" | "path"; // newest or largest first; path is A to Z
  limit?: number; // at most 100
  offset?: number;
}

export interface NotePage {
  path: string;
  content: string;
  page: number; // 1-based
  pages: number;
  modifiedAt: string;
  /** Said when this is what the index has, because the file can't be read anymore. */
  outdated?: string;
}

export interface ExactResult {
  matches: number; // true total, never capped
  notes: number;
  hits: { path: string; line: number; text: string }[]; // the first 100
}

export interface RelatedNote {
  path: string;
  title: string;
  why: "links to" | "linked from" | "similar";
}

export interface Facets {
  folders: { path: string; notes: number }[]; // counts include subfolders
  tags: { tag: string; notes: number }[]; // most used first
}

export interface IndexStatus {
  state: "idle" | "indexing" | "embedding" | "error";
  notes: number;
  sections: number;
  embedded: number; // sections with a vector for the current embedding model
  failed: string[]; // notes that couldn't be read
  /** Those that changed since the folder was chosen. Only choosing it again helps. */
  changed?: string[];
  done?: number;
  total?: number;
  message?: string; // written for the user
  /** Why the second model isn't putting matches in order right now, written for the user. Search itself works. */
  rerankProblem?: string;
  /** What an error is about, so the interface can offer the step that helps. */
  problem?: "folder" | "key" | "credit" | "provider" | "network" | "other";
  updatedAt: number | null;
}

/** A note a question may be about. */
export interface RelevantNote {
  path: string;
  /** Good enough to read. The others only share something with the question. */
  likely: boolean;
}

export interface EngineConfig {
  excluded: string[]; // folders never indexed or read
  /** null keeps every note on the device: search by words only. */
  embedding: {
    model: string;
    /** OpenRouter's names for the companies the user agreed to. No other may receive anything. */
    providers: string[];
    allowTraining: boolean;
  } | null;
  /** A second model that puts the best matches of a search first. Null or missing keeps the engine's own order. */
  rerank?: {
    model: string;
    /** The companies the user agreed to. No other may receive anything. */
    providers: string[];
    allowTraining: boolean;
  } | null;
}

export interface Engine {
  configure(config: EngineConfig): Promise<void>;
  /** Pick up added, changed, moved and deleted notes. */
  sync(): Promise<IndexStatus>;
  rebuild(): Promise<IndexStatus>;
  status(): Promise<IndexStatus>;
  onStatus(cb: (s: IndexStatus) => void): () => void;
  /** The folder was chosen again. Only what changed is read. */
  setFolder(source: FolderSource): Promise<IndexStatus>;

  search(query: string, opts?: { filters?: Filters; limit?: number; mode?: "auto" | "keyword"; rerank?: boolean }): Promise<SectionHit[]>;
  /** Every note a question is about, best first. Unlike a search, it leaves out what only shares a word. */
  relevant(question: string, opts?: { filters?: Filters; mode?: "auto" | "keyword" }): Promise<RelevantNote[]>;
  findExact(text: string, filters?: Filters): Promise<ExactResult>;
  listNotes(query?: ListQuery): Promise<NoteList>;
  /** The live file, and the index only when that can't be read anymore. `heading` narrows it to that section. */
  readNote(path: string, opts?: { heading?: string; page?: number }): Promise<NotePage>;
  related(path: string, limit?: number): Promise<RelatedNote[]>;
  facets(): Promise<Facets>;
  /**
   * What preparing the vault with this model would still send. `ready` is false
   * until every note has been read once, because the numbers are too low before.
   */
  estimateEmbedding(model: string): Promise<{ sections: number; tokens: number; ready: boolean }>;
  close(): Promise<void>;
  /** The text at each of these places when it is still the same, and null when it isn't, or can't be read. One result for each place. */
  recall(places: NotePlace[]): Promise<(string | null)[]>;
}

/** Where a text was in a note, and its fingerprint. Without lines it is a page, or everything up to its end. */
export interface NotePlace {
  path: string;
  /** 1-based and inclusive. The text can also be a part of these lines. */
  startLine?: number;
  endLine?: number;
  heading?: string;
  page?: number;
  /** From lib/fingerprint.ts. */
  was: string;
}

/** Stored on every chat message. */
export interface MessageMeta {
  createdAt: string;
  model?: string;
  vaultId?: string; // whose notes the tools looked at
  /** Ids of the entries that went along from the memory. */
  recalled?: string[];
  effort?: string; // how long the model was asked to think, if it was
  /** The answer ended before it was finished: at the person's own limit, or because the model can't write more. */
  cut?: "limit" | "model";
  /** `cached` is the part of `input` the provider still had from an earlier request. `cost` is in US dollars, with that of the `web` searches. */
  usage?: {
    input: number;
    output: number;
    cost: number | null;
    cached?: number;
    web?: number;
    /** The first request, with the question. Every later one sends it all again, with what was looked up. */
    sent?: { tokens: number; cost: number | null };
    /** How many requests there were. */
    requests?: number;
    /** The part of `cost` for `input`, or null when that can't be told apart. */
    inputCost?: number | null;
    /** The part of `cost` for the web searches. */
    webCost?: number;
  };
}
