/** Tells what is wrong when the folder, or the engine that reads it, lets a run down. */

import type { Engine, IndexStatus } from "../engine/protocol";

// kept with the report, so it is mostly read in the tab that took over
const MOVED = "askvault was opened in another tab, so this stopped.";

/** Has the engine look for changes in the folder. Unless that worked, the index may be behind. */
export async function lookForChanges(engine: Engine): Promise<{ worked: boolean; status: IndexStatus | null }> {
  const since = Date.now();
  const status = await engine.sync().catch(() => null);
  // an error can also be about search by meaning, while the folder is fine
  const behind = status?.state === "error" && (status.updatedAt ?? 0) < since;
  return { worked: !!status && status.state !== "blocked" && !behind, status };
}

/**
 * Tells a problem with one note from a problem with the folder or the engine,
 * where every note would fail. Null when only this note is affected.
 */
export async function vaultProblem(engine: Engine, err: unknown): Promise<string | null> {
  const { worked, status } = await lookForChanges(engine);
  return worked ? null : status?.state === "blocked" ? MOVED : (status?.message ?? reasonFor(err));
}

/** Brings the index up to date before notes are chosen from it. When that fails, this says what may be missing. */
export async function checkFolder(engine: Engine): Promise<string | undefined> {
  const { worked, status } = await lookForChanges(engine);
  if (worked) return undefined;
  const last = status?.updatedAt && new Date(status.updatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  return `Your folder couldn't be checked just now, so ${last ? `notes added or changed since ${last}` : "some notes"} may be missing.`;
}

export function reasonFor(err: unknown): string {
  const { name, message } = (err ?? {}) as Error;
  if (name === "QuotaExceededError") return "This browser is out of storage space.";
  return message || "Something went wrong. Try again.";
}
