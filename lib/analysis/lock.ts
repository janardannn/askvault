/**
 * Makes sure only one place works on a report. Tabs of one browser share a
 * lock, which the browser lets go of when a tab closes. Another browser is
 * known by the last time its reading was saved.
 */

import { desk } from "../desk";

/** A reading is saved at least this often, also when there is nothing new. */
export const SIGN_OF_LIFE = 30_000;
/** One that hasn't been saved for this long has stopped. */
const SILENT = 90_000;

/** For how many more milliseconds a reading counts as going on in another browser. 0 when it has stopped. By the server's clock. */
export const goesOnFor = (id: string): number => Math.max(0, (desk().savedAt("report", id) ?? 0) + SILENT - desk().now());

// for browsers without the lock manager, this page is all that can be checked
const here = new Set<string>();

const nameOf = (id: string) => `askvault.report.${id}`;

/** Resolves with a function that lets go, or null when another tab has it. */
export function lockReport(id: string, { wait = false } = {}): Promise<(() => void) | null> {
  const name = nameOf(id);
  const locks = globalThis.navigator?.locks;
  if (!locks) {
    if (here.has(name)) return Promise.resolve(null);
    here.add(name);
    return Promise.resolve(() => void here.delete(name));
  }
  return new Promise((resolve, reject) => {
    locks
      .request(name, { ifAvailable: !wait }, (lock) =>
        lock ? new Promise<void>((release) => resolve(release)) : resolve(null),
      )
      .catch(reject);
  });
}

export async function isLocked(id: string): Promise<boolean> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return here.has(nameOf(id));
  const { held = [] } = await locks.query();
  return held.some((lock) => lock.name === nameOf(id));
}
