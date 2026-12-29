/** Seals what must not be readable in a database, with AES-256-GCM, and opens it again. */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const FORMAT = 1;
const NONCE = 12;
const TAG = 16;
const HEAD = 1 + NONCE + TAG;

/** The wrong key, the wrong place, or bytes that were changed. */
export class Unreadable extends Error {
  constructor() {
    super("This can't be opened.");
    this.name = "Unreadable";
  }
}

/** A key of its own for each purpose, so that one can't stand in for another. */
export function keyFrom(master: string, purpose: "auth" | "wrap" | "cookie"): Buffer {
  return Buffer.from(hkdfSync("sha256", master, "askvault", `askvault/${purpose}`, 32));
}

export const newDataKey = (): Buffer => randomBytes(32);

/** `about` says what this is. It isn't kept with the bytes, and they open only under the same words. */
export function seal(key: Buffer, about: string, plain: Uint8Array): Uint8Array<ArrayBuffer> {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(`${FORMAT}:${about}`));
  const sealed = new Uint8Array(HEAD + plain.length);
  sealed[0] = FORMAT;
  sealed.set(nonce, 1);
  sealed.set(cipher.update(plain), HEAD);
  cipher.final(); // nothing is left in this mode, but it makes the tag
  sealed.set(cipher.getAuthTag(), 1 + NONCE);
  return sealed;
}

export function open(key: Buffer, about: string, sealed: Uint8Array): Buffer {
  if (sealed.length < HEAD || sealed[0] !== FORMAT) throw new Unreadable();
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(1, 1 + NONCE), { authTagLength: TAG });
  decipher.setAAD(Buffer.from(`${FORMAT}:${about}`));
  decipher.setAuthTag(sealed.subarray(1 + NONCE, HEAD));
  try {
    const plain = decipher.update(sealed.subarray(HEAD));
    decipher.final();
    return plain;
  } catch {
    throw new Unreadable();
  }
}
