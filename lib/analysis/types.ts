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
  /** Notes that couldn't be opened, so nobody knows whether they belong here. */
  unsure: string[];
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
  droppedQuotes: number; // quotes the model made up
  markdown: string; // empty until the report is written
  estimatedCost: number | null;
  cost: number;
  error?: string;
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
  plan(question: string, scope: Scope): Promise<RunPlan>;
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
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  exportMarkdown(report: Report): string;
  subscribe(cb: (report: Report) => void): () => void;
}
