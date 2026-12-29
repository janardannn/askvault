/** How much is still only in this tab. It would be lost if the tab went away now. */

import { deskIfOpen } from "./desk";

const others = new Set<() => number>();

/** For what isn't saved through the desk. Returns how to stop. */
export function alsoUnsaved(count: () => number): () => void {
  others.add(count);
  return () => void others.delete(count);
}

export const unsavedNow = (): number => [...others].reduce((sum, count) => sum + count(), deskIfOpen()?.unsaved().count ?? 0);
