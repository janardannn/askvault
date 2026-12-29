/** Stands for a text without holding it: the same for the same text, and with how long it was. */

import { hashText } from "./engine/indexer";

export const fingerprintOf = (text: string): string => `${text.length}.${hashText(text)}`;

/** How many characters the text had, or null when this isn't a fingerprint. */
export function lengthIn(was: string): number | null {
  const size = /^(\d{1,9})\./.exec(was)?.[1];
  return size === undefined ? null : Number(size);
}

/** Whether this can only be a fingerprint, and not a text somebody put in its place. */
export const isFingerprint = (value: unknown): value is string => typeof value === "string" && /^\d{1,9}\.[a-z0-9-]{1,40}$/.test(value);
