/** Makes sure only one tab works on a report. Chrome lets go by itself when a tab closes. */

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
