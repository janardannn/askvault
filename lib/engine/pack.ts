/**
 * A pack: some embeddings of one model as bytes, the way they are saved.
 * "AV1", the numbers in each embedding (uint16), how many embeddings (uint32), when
 * they were packed (uint32, in seconds), their hashes, all the numbers, and a
 * checksum of everything before it (uint32).
 */

import { LARGEST_PACK } from "../api";
import { hashText } from "./indexer";

/** The hash of a section's text, and its embedding with one byte for each number. */
export type Vectors = [string, Int8Array][];

const MARK = [0x41, 0x56, 0x31]; // "AV1"
const HEAD = 13;
const SUM = 4;

/** Usually one pack. More when it would be too large, or when the embeddings don't have the same length. */
export function toPacks(vectors: Vectors): Uint8Array<ArrayBuffer>[] {
  const packs: Uint8Array<ArrayBuffer>[] = [];
  const byLength = new Map<number, Vectors>();
  for (const v of vectors) {
    const alike = byLength.get(v[1].length);
    if (alike) alike.push(v);
    else byLength.set(v[1].length, [v]);
  }
  for (const [length, alike] of byLength) {
    let some: Vectors = [];
    let size = HEAD + SUM;
    for (const v of alike) {
      const more = 1 + v[0].length + length;
      if (some.length && size + more > LARGEST_PACK) {
        packs.push(encode(some, size));
        some = [];
        size = HEAD + SUM;
      }
      some.push(v);
      size += more;
    }
    if (some.length) packs.push(encode(some, size));
  }
  return packs;
}

function encode(vectors: Vectors, size: number): Uint8Array<ArrayBuffer> {
  const pack = new Uint8Array(size);
  const view = new DataView(pack.buffer);
  pack.set(MARK);
  view.setUint16(3, vectors[0][1].length);
  view.setUint32(5, vectors.length);
  view.setUint32(9, Date.now() / 1000);
  let at = HEAD;
  for (const [hash] of vectors) {
    pack[at++] = hash.length;
    for (let i = 0; i < hash.length; i++) pack[at++] = hash.charCodeAt(i); // hashes are plain letters and digits
  }
  for (const [, v] of vectors) {
    pack.set(new Uint8Array(v.buffer, v.byteOffset, v.length), at);
    at += v.length;
  }
  view.setUint32(at, checksum(pack.subarray(0, at)));
  return pack;
}

export interface Pack {
  vectors: Vectors;
  /** Tells packs with the same embeddings by their content, whenever they were made. */
  name: string;
  packedAt: number;
}

/** Null when it isn't whole, or not something askvault made. */
export function fromPack(pack: Uint8Array): Pack | null {
  if (pack.length < HEAD + SUM || MARK.some((byte, i) => pack[i] !== byte)) return null;
  const view = new DataView(pack.buffer, pack.byteOffset, pack.length);
  const end = pack.length - SUM;
  if (view.getUint32(end) !== checksum(pack.subarray(0, end))) return null;
  const length = view.getUint16(3);
  const count = view.getUint32(5);
  const hashes: string[] = [];
  let at = HEAD;
  while (hashes.length < count && at < end) {
    const next = at + 1 + pack[at];
    hashes.push(String.fromCharCode(...pack.subarray(at + 1, next)));
    at = next;
  }
  if (hashes.length !== count || at + count * length !== end) return null;
  return {
    vectors: hashes.map((hash, i) => [hash, new Int8Array(pack.buffer, pack.byteOffset + at + i * length, length)]),
    name: `${hashText(hashes.join())}-${checksum(pack.subarray(at, end)).toString(36)}`,
    packedAt: view.getUint32(9),
  };
}

/** FNV-1a: quick, and any single wrong byte changes it. */
function checksum(bytes: Uint8Array): number {
  let sum = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) sum = Math.imul(sum ^ bytes[i], 0x01000193);
  return sum >>> 0;
}
