/** What everything that learns has in common: one at a time, and the same words when it fails. */

import { Unfinished, problemWith } from "../analysis/ask";

/** The next one has to see that this is done, but not to wait for a server that is away. */
export const LONGEST_SAVE = 10_000;

/** One tab at a time, so that nothing is paid for twice. */
export async function inTurn(run: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return run();
  await navigator.locks.request("askvault.learning", run);
}

/** They are written for Thorough, which can be continued. */
export function wordsFor(err: unknown, model: string): string {
  return problemWith(err instanceof Unfinished ? err.cause : err, model).message.replace(/,? then continue\.$/, ".");
}
