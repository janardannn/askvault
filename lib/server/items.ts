/** Items and packs of embeddings, between a person's database and the shapes that the page knows. */

import { createHash } from "node:crypto";
import { z } from "zod";
import { ITEM_KINDS, SAFE_ID, type ItemKind, type ItemVersion } from "@/lib/api";
import type { Row } from "./store";
import { Refused } from "./trouble";

const LARGEST_NUMBER = 2_000_000_000;

export const kindShape = z.enum(ITEM_KINDS);
export const idShape = z.string().regex(SAFE_ID).refine((id) => !/^\.+$/.test(id));
export const saveShape = z
  .object({ kind: kindShape, id: idShape, base: z.number().int().min(0).max(LARGEST_NUMBER), token: z.string().regex(/^[\w-]{1,40}$/), data: z.unknown() })
  // without it, a save that was cut short would delete
  .refine((save) => save.data !== undefined);

type Version = Omit<Row, "body">;

export const versionOf = ({ kind, id, version, at, gone }: Version): ItemVersion => ({ kind: kind as ItemKind, id, version, at, ...(gone && { gone: true as const }) });

export function bytesOfItem(data: unknown): Uint8Array {
  try {
    return Buffer.from(JSON.stringify(data));
  } catch {
    throw new Refused("This can't be saved, because it goes too deep."); // thousands of lists in lists
  }
}

const text = new TextDecoder();
/** As JSON, without reading what is in it. An item that can't be opened any more has no data, although it isn't gone. */
export const itemLine = (row: Row) => `${JSON.stringify(versionOf(row)).slice(0, -1)},"data":${row.body ? text.decode(row.body) : "null"}}`;

/** Where the embeddings of a model are kept. Names of models can be longer than names of kinds. */
export const kindOfModel = (model: string) => `vectors-${createHash("sha256").update(model).digest("base64url").slice(0, 40)}`;
export const modelShape = z.string().regex(/^[\x21-\x7e]{1,200}$/);

/** The length of what follows, the length of the id, the id, and the bytes. */
export function framed(id: string, bytes: Uint8Array): Uint8Array {
  const name = Buffer.from(id);
  const frame = Buffer.alloc(5 + name.length + bytes.length);
  frame.writeUInt32BE(bytes.length, 0);
  frame.writeUInt8(name.length, 4);
  frame.set(name, 5);
  frame.set(bytes, 5 + name.length);
  return frame;
}
