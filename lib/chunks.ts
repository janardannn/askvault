/**
 * A person's notes as chunks, locked in the browser with their passphrase, for
 * browsers that can't read the folder. Packs hold the chunks of some notes each.
 * One list says which note is in which pack. The database sees only how much there is.
 */

import { CantOpen, seal, unseal } from "./lock";
import { serverProblem } from "./problem";

export interface NoteState {
  path: string;
  /** Last edit. */
  modified: number;
  size: number;
}
interface PackedNote {
  path: string;
  modified: number;
  /** In order. Together they are the note. */
  chunks: string[];
}
interface PackList {
  v: 1;
  /** When the folder was last compared with this. */
  at: number;
  /** The folder's name. */
  label: string;
  packs: { id: string; notes: [path: string, modified: number, size: number][] }[];
}

/** Where the locked things are kept. Ids look like "<vault>.list" and "<vault>.<random>". */
export interface ChunkStore {
  get(id: string): Promise<string | null>;
  save(id: string, sealed: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Every id there is, of all vaults. */
  ids(): Promise<string[]>;
}

export const CHUNK = 4_000; // characters
const NOTES_IN_PACK = 60;
const PACK = 400_000; // characters before packing

/** Cuts at the last blank line or line end that fits, so a chunk reads well on its own. */
export function cut(text: string, most = CHUNK): string[] {
  const out: string[] = [];
  let from = 0;
  while (text.length - from > most) {
    const piece = text.slice(from, from + most);
    const at = [piece.lastIndexOf("\n\n") + 2, piece.lastIndexOf("\n") + 1, piece.lastIndexOf(" ") + 1].find((i) => i > most / 2) ?? most;
    // never through the middle of a character
    const end = at === most && /[\uD800-\uDBFF]/.test(piece[most - 1]) ? most - 1 : at;
    out.push(text.slice(from, from + end));
    from += end;
  }
  out.push(text.slice(from));
  return out;
}

export interface Kept {
  /** Notes that were written now. */
  written: number;
  /** All that are saved. */
  notes: number;
  /** Notes that don't fit in a request even alone, such as one with large pictures pasted in as text. */
  tooLarge: string[];
  at: number;
}

const listId = (vaultId: string) => `${vaultId}.list`;
const nameOf = (id: string) => `chunk/${id}`;

/** What can't be opened is as good as gone. That there was no answer says nothing about it. */
const ifDamaged = <T>(instead: T) => (err: unknown): T => {
  if (err instanceof CantOpen) return instead;
  throw err;
};

async function readList(store: ChunkStore, key: CryptoKey, vaultId: string): Promise<PackList | null> {
  const sealed = await store.get(listId(vaultId));
  return sealed === null ? null : unseal<PackList>(key, nameOf(listId(vaultId)), sealed);
}

/**
 * Makes what is saved the same as the folder. Packs with a note that changed or
 * went are written anew without it, and the old ones deleted, so nothing old stays.
 * `notes` never holds one from a folder that was left out.
 */
export async function keepChunks(opts: {
  store: ChunkStore;
  key: CryptoKey;
  vaultId: string;
  label: string;
  notes: NoteState[];
  /** Null when the note can't be read right now. It stays as it was saved. */
  read: (path: string) => Promise<string | null>;
  now?: () => number;
  onStep?: (done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<Kept> {
  const { store, key, vaultId, label, read, onStep, signal, now = Date.now } = opts;
  const notes = new Map(opts.notes.map((n) => [n.path, n]));
  // a list that can't be opened belongs to a lock that is gone, and so do its packs
  const list = (await readList(store, key, vaultId).catch(ifDamaged(null))) ?? { v: 1 as const, at: 0, label, packs: [] };

  const same = ([path, modified, size]: PackList["packs"][0]["notes"][0]) => {
    const n = notes.get(path);
    return !!n && n.modified === modified && n.size === size;
  };
  const there = new Set((await store.ids()).filter((id) => id.startsWith(`${vaultId}.`)));
  const kept = list.packs.filter((p) => there.has(p.id) && p.notes.length > 0 && p.notes.every(same));
  const stale = list.packs.filter((p) => !kept.includes(p));
  const saved = new Set(kept.flatMap((p) => p.notes.map(([path]) => path)));
  const todo = opts.notes.filter((n) => !saved.has(n.path));
  const clear = async (packs: PackList["packs"]) => {
    for (const id of there) {
      if (id === listId(vaultId) || packs.some((p) => p.id === id)) continue;
      await store.remove(id);
      there.delete(id);
    }
  };
  // what an earlier try that stopped halfway left over. Every try would add to it, until the database is full
  await clear(list.packs);
  if (!todo.length && !stale.length) {
    const at = now();
    await store.save(listId(vaultId), await seal(key, nameOf(listId(vaultId)), { ...list, label, at } satisfies PackList));
    return { written: 0, notes: saved.size, tooLarge: [], at };
  }

  // what couldn't be read now is taken from the old packs
  const old = new Map<string, PackedNote>();
  let oldIsRead = false;
  const before = async (path: string): Promise<PackedNote | undefined> => {
    if (!oldIsRead) {
      oldIsRead = true;
      for (const pack of stale) for (const n of await openPack(store, key, pack.id).catch(ifDamaged([]))) old.set(n.path, n);
    }
    return old.get(path);
  };

  const packs = [...kept];
  let waiting: { state: NoteState; note: PackedNote }[] = [];
  let length = 0;
  let written = 0;
  const tooLarge: string[] = [];
  const flush = async () => {
    if (!waiting.length) return;
    const pack = waiting;
    [waiting, length] = [[], 0];
    const id = `${vaultId}.${crypto.randomUUID()}`;
    try {
      await store.save(id, await seal(key, nameOf(id), pack.map((w) => w.note)));
    } catch (err) {
      if (pack.length > 1 || serverProblem(err)?.code !== "too-large") throw err;
      return void tooLarge.push(pack[0].note.path); // the others are saved without it
    }
    packs.push({ id, notes: pack.map(({ state: s }) => [s.path, s.modified, s.size]) });
    written += pack.length;
  };
  for (const [i, state] of todo.entries()) {
    signal?.throwIfAborted();
    const text = await read(state.path);
    const note = text === null ? await before(state.path) : { path: state.path, modified: state.modified, chunks: cut(text) };
    if (note) {
      const size = note.chunks.reduce((sum, c) => sum + c.length, 0);
      if (length + size > PACK) await flush(); // so a large one is always alone
      // one that couldn't be read is marked as old, so the next time tries again
      waiting.push({ state: text === null ? { ...state, modified: 0 } : state, note });
      length += size;
      if (waiting.length === NOTES_IN_PACK || length > PACK) await flush();
    }
    onStep?.(i + 1, todo.length);
  }
  await flush();
  signal?.throwIfAborted();
  const at = now();
  // the list first: if this stops halfway, old packs are only left over, and nothing is missing
  await store.save(listId(vaultId), await seal(key, nameOf(listId(vaultId)), { v: 1, at, label, packs } satisfies PackList));
  await clear(packs);
  return { written, notes: packs.reduce((sum, p) => sum + p.notes.length, 0), tooLarge, at };
}

/** Takes notes out of what is saved, and leaves everything else as it was. For when there is no folder to compare it with. */
export async function takeOut({ store, key, vaultId, gone, signal }: { store: ChunkStore; key: CryptoKey; vaultId: string; gone: (path: string) => boolean; signal?: AbortSignal }): Promise<void> {
  const list = await readList(store, key, vaultId);
  const notes = list?.packs.flatMap((p) => p.notes) ?? [];
  if (!list || !notes.some(([path]) => gone(path))) return;
  const stay = notes.filter(([path]) => !gone(path)).map(([path, modified, size]) => ({ path, modified, size }));
  await keepChunks({ store, key, vaultId, label: list.label, notes: stay, read: async () => null, now: () => list.at, signal });
}

const openPack = async (store: ChunkStore, key: CryptoKey, id: string): Promise<PackedNote[]> => {
  const sealed = await store.get(id);
  return sealed === null ? [] : unseal<PackedNote[]>(key, nameOf(id), sealed);
};

export interface SavedNotes {
  label: string;
  /** When they were last compared with the folder. */
  at: number;
  files: { path: string; file: File }[];
  /** Notes that are on the list but couldn't be opened. */
  missing: number;
}

/** Puts the notes together again, in memory only. Null when nothing is saved for this vault. */
export async function openChunks({ store, key, vaultId, leftOut, onStep }: { store: ChunkStore; key: CryptoKey; vaultId: string; /** Whether a folder was left out since. */ leftOut: (path: string) => boolean; onStep?: (done: number, total: number) => void }): Promise<SavedNotes | null> {
  const list = await readList(store, key, vaultId);
  if (!list) return null;
  const files: SavedNotes["files"] = [];
  const expected = new Set(list.packs.flatMap((p) => p.notes.map(([path]) => path)).filter((p) => !leftOut(p)));
  let done = 0;
  const next = list.packs.values();
  const worker = async () => {
    for (const { id } of next) {
      for (const { path, modified, chunks } of await openPack(store, key, id).catch(() => [])) {
        if (!expected.delete(path)) continue; // left out since, or there twice
        files.push({ path, file: new File([chunks.join("")], path.split("/").at(-1)!, { lastModified: modified, type: "text/markdown" }) });
      }
      onStep?.(++done, list.packs.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { label: list.label, at: list.at, files, missing: expected.size };
}

/** Deletes everything saved of one vault's notes, or of all. Works without the passphrase. */
export async function dropChunks(store: ChunkStore, vaultId?: string): Promise<void> {
  for (const id of await store.ids()) if (!vaultId || id.startsWith(`${vaultId}.`)) await store.remove(id);
}
