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
  droppedQuotes: number; // quotes the model made up
  markdown: string; // empty until the report is written
  estimatedCost: number | null;
  cost: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Analysis {
  plan(question: string, scope: Scope): Promise<RunPlan>;
  /** Returns the report id at once; follow it with subscribe(). */
  start(plan: RunPlan): Promise<string>;
  pause(id: string): Promise<void>;
  /** Continues after a pause, a closed tab or the cost stop. */
  resume(id: string): Promise<void>;
  retryFailed(id: string): Promise<void>;
  /** Same question again, re-reading only notes that changed. Same report id. */
  rerun(id: string): Promise<void>;
  list(): Promise<Report[]>; // newest first
  get(id: string): Promise<Report | null>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  exportMarkdown(report: Report): string;
  subscribe(cb: (report: Report) => void): () => void;
}
