/** Stands for a text without holding it: the same for the same text, and with how long it was. */

import { hashText } from "./engine/indexer";

export const fingerprintOf = (text: string): string => `${text.length}.${hashText(text)}`;

/** How many characters the text had, or null when this isn't a fingerprint. */
export function lengthIn(was: string): number | null {
  const size = /^(\d{1,9})\./.exec(was)?.[1];
  return size === undefined ? null : Number(size);
}
