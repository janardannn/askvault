/** Changes which notes a report is about, and keeps what else it says in step. */

import { isLeftOut } from "../vault-browser";
import type { Progress } from "./run";
import type { NoteResult, Report } from "./types";

const droppedFrom = (notes: NoteResult[]) => notes.reduce((sum, n) => sum + (n.dropped ?? 0), 0);

export function withNotes(report: Report, notes: NoteResult[]): Report {
  // reports from before only have a total, which stays until each note has its own count
  const counted = notes.every((n) => n.status !== "read" || n.dropped !== undefined);
  const older = counted ? 0 : report.droppedQuotes - droppedFrom(report.notes);
  return { ...report, notes, droppedQuotes: older + droppedFrom(notes) };
}

/**
 * Takes out all that came from folders the user has left out since. Condensed
 * and written text goes too, since it is only used for the very same findings.
 */
export function takeOut(report: Report, progress: Progress, folders: string[]): { report: Report; progress: Progress } {
  const notes = report.notes.filter((n) => !isLeftOut(n.path, folders));
  const gone = report.notes.length - notes.length;
  if (!gone) return { report, progress };
  // it keeps its notes then, so it can go on once a folder is taken back
  if (!notes.length) throw new Error("All notes of this report are in folders you left out since.");
  const partly = Object.fromEntries(Object.entries(progress.partly).filter(([path]) => !isLeftOut(path, folders)));
  return { report: { ...withNotes(report, notes), leftOut: (report.leftOut ?? 0) + gone }, progress: { ...progress, partly } };
}
