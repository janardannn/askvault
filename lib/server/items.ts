/** Items and packs of embeddings, between a person's database and the shapes that the page knows. */

import { createHash } from "node:crypto";
import { z } from "zod";
import { isChatKind, ITEM_KINDS, PAGE, PAGE_NOW, SAFE_ID, type ItemKind, type ItemVersion } from "@/lib/api";
import type { Row, Store } from "./store";
import { Refused, Trouble } from "./trouble";

const LARGEST_NUMBER = 2_000_000_000;

export const kindShape = z.enum(ITEM_KINDS);
export const idShape = z.string().regex(SAFE_ID).refine((id) => !/^\.+$/.test(id));
export const saveShape = z
  .object({ kind: kindShape, id: idShape, base: z.number().int().min(0).max(LARGEST_NUMBER), token: z.string().regex(/^[\w-]{1,40}$/), data: z.unknown(), lock: z.string().max(80).optional() })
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

/** Which lock the chats and the memory in a database have. It stays the same with a new passphrase, see LockedKey. Null when there is none, or it is damaged, so that nothing can be opened with it any more. */
export async function lockIn(store: Store): Promise<string | null> {
  const [row] = await store.read("lock", ["key"]);
  try {
    return row?.body ? (JSON.parse(JSON.parse(text.decode(row.body))).id ?? null) : null;
  } catch {
    return null;
  }
}

/** What is locked with a lock that is gone could never be opened again. */
export async function checkLock(store: Store, lock: string | undefined) {
  if (lock !== undefined && (await lockIn(store)) !== lock) throw new Trouble("other-lock", "Your passphrase was started over in another place, so this can't be saved with the old one.");
}

const isOld = (request: Request) => !(Number(request.headers.get(PAGE)) >= PAGE_NOW);
/** Keeps chats from a page that can't open them, see PAGE. It would show them as damaged, or not at all. */
export function checkPage(request: Request, kinds: ItemKind[]) {
  if (isOld(request) && kinds.some(isChatKind)) throw new Refused("askvault was updated since this tab was opened, so load the page again. If a change isn't saved yet, download your chats before that, and import the file afterwards under Settings, Database.");
}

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
