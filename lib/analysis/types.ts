/** Thorough mode: read every chosen note, check every quote, report the coverage. */

import type { Filters } from "../engine/protocol";

export type Scope =
  | { kind: "filters"; filters: Filters } // every note matching these
  | { kind: "relevant"; filters?: Filters } // every note the search finds relevant
  | { kind: "notes"; paths: string[] };

export interface PlannedNote {
  path: string;
  title: string;
  date: string;
  tokens: number;
}

export interface RunPlan {
  question: string;
  scope: Scope;
  notes: PlannedNote[]; // the user may remove some before starting
  /** Notes that share something with the question, but not enough to read them unasked. Not in the totals. */
  maybe?: PlannedNote[];
  /** Notes that couldn't be opened, so nobody knows whether they belong here. */
  unsure: string[];
  /** Set when the folder couldn't be checked, so newer notes may be missing. Written for the user. */
  unchecked?: string;
  model: string;
  tokens: number;
  estimatedCost: number | null; // US dollars; null when the price is unknown
}

export interface Finding {
  path: string;
  claim: string;
  quote: string; // confirmed to be in the note, word for word
  line: number;
}

export interface NoteResult {
  path: string;
  hash: string; // of the text that was read, so a rerun can skip unchanged notes
  status: "waiting" | "read" | "failed";
  error?: string;
  findings: Finding[];
  dropped?: number; // quotes the model made up for this note
}

export interface Report {
  id: string;
  title: string;
  question: string;
  scope: Scope;
  model: string;
  vaultId: string;
  vaultLabel: string;
  /** "over-budget" means it stopped itself 25% above the estimate. */
  state: "running" | "paused" | "over-budget" | "done" | "failed";
  notes: NoteResult[];
  /** Notes that couldn't be opened, so nobody knows whether they belong here. */
  unsure?: string[];
  /** As in the plan, for the last time the notes were chosen. */
  unchecked?: string;
  /** How many notes were taken out because the user has left their folder out since. */
  leftOut?: number;
  droppedQuotes: number; // quotes the model made up, all notes together
  markdown: string; // empty until the report is written
  /** When its text was written, the first time and the last. A new name or a pause changes neither. */
  written?: { first: number; last: number };
  estimatedCost: number | null;
  cost: number;
  error?: string;
  /** The last run that worked on it. Tells two browsers apart, so that they never work on it both. */
  by?: string;
  createdAt: number;
  updatedAt: number;
}

/** Continue, read the failed notes again, or ask the same question again. */
export type NextStep = "resume" | "retry" | "rerun";

/** What a next step would take. It runs as agreed here, or not at all. */
export interface NextRun {
  step: NextStep;
  notes: number; // to read; unchanged notes aren't read again
  model: string;
  modelChanged: boolean; // the model agreed to before can't be used any more
  tokens: number;
  estimatedCost: number | null; // of what is still to do, writing the report included
  /** False when the user already agreed to all of it. */
  needsYes: boolean;
}

export interface Analysis {
  /** `model` is a choice for this run alone; without one, the model for all chats is used. */
  plan(question: string, scope: Scope, model?: string): Promise<RunPlan>;
  /** Returns the report id at once; follow it with subscribe(). */
  start(plan: RunPlan): Promise<string>;
  pause(id: string): Promise<void>;
  /** Sends nothing and changes nothing. */
  preview(id: string, step: NextStep): Promise<NextRun>;
  /**
   * Keeps the report id. Uses the agreed model, stops 25% above the agreed cost,
   * and refuses when there is more to read than was agreed.
   */
  proceed(id: string, agreed: NextRun): Promise<void>;
  list(): Promise<Report[]>; // newest first
  get(id: string): Promise<Report | null>;
  /** Whether a report is about the open vault, also when that was moved or got another name since. */
  isHere(report: Report): Promise<boolean>;
  /** Whether this id is one of the person's other vaults. */
  isOtherVault(id: string): Promise<boolean>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  exportMarkdown(report: Report): string;
  /** `isRunHere` says that this tab reads for it, not another one. */
  subscribe(cb: (report: Report, isRunHere: boolean) => void): () => void;
}
