/**
 * The copy of the notes in the person's own database, locked with their
 * passphrase. It is kept like the folder while that is open, and it stands in
 * for the folder in browsers that can't read it.
 */

import { dropChunks, keepChunks, openChunks, takeOut, type Kept } from "./chunks";
import { readWhole } from "./analysis/read";
import type { Engine, NoteMeta } from "./engine/protocol";
import type { FolderSource } from "./folder";
import { LockedItems } from "./locked-items";
import type { Remote } from "./remote";
import { excludedIn, getSettings, saveSettings } from "./settings";
import { isLeftOut } from "./vault-browser";

export interface SavedCopy {
  vaultId: string;
  source: Extract<FolderSource, { kind: "files" }>;
  /** When it was last compared with the folder. */
  at: number;
  /** Notes that are in it but couldn't be opened. */
  missing: number;
}

const LIST = ".list";

/** The vaults that have one, the newest first. Works without the passphrase. */
export async function savedCopies(remote: Remote): Promise<{ vaultId: string; at: number }[]> {
  const { versions } = await remote.versions(["chunk"]);
  return versions
    .filter((v) => !v.gone && v.id.endsWith(LIST))
    .map((v) => ({ vaultId: v.id.slice(0, -LIST.length), at: v.at }))
    .sort((a, b) => b.at - a.at);
}

/** Null when there is none, or none of its notes may be used any more. */
export async function openCopy(remote: Remote, key: CryptoKey, vaultId: string, onStep?: (done: number, total: number) => void): Promise<SavedCopy | null> {
  const leftOut = (path: string) => isLeftOut(path, excludedIn(getSettings(), vaultId));
  const saved = await openChunks({ store: new LockedItems(remote, "chunk"), key, vaultId, leftOut, onStep });
  if (!saved || (!saved.files.length && !saved.missing)) return null;
  return { vaultId, at: saved.at, missing: saved.missing, source: { kind: "files", name: saved.label, files: saved.files } };
}

/** One at a time in this browser: each save writes packs of its own, and what is being deleted mustn't be written meanwhile. */
const inTurn = async <T>(vaultId: string, work: () => Promise<T>, signal?: AbortSignal): Promise<T> =>
  navigator.locks ? await navigator.locks.request(`askvault.copy.${vaultId}`, { signal }, work) : await work();

type Keeping = { remote: Remote; key: CryptoKey; vaultId: string; label: string; notes: NoteMeta[]; engine: Engine; signal: AbortSignal; onStep?: (done: number, total: number) => void };

/**
 * Makes the copy the same as the folder. Never holds anything from a folder that is left out, whatever `notes` says.
 * An empty list can also be a disk that isn't there. Then only what is left out goes, and it resolves with null.
 */
export const keepCopy = (opts: Keeping): Promise<Kept | null> => inTurn(opts.vaultId, () => keep(opts), opts.signal);

async function keep({ remote, key, vaultId, label, notes, engine, signal, onStep }: Keeping): Promise<Kept | null> {
  const store = new LockedItems(remote, "chunk");
  const mayUse = (path: string) => !isLeftOut(path, excludedIn(getSettings(), vaultId));
  if (!notes.length) {
    await takeOut({ store, key, vaultId, gone: (path) => !mayUse(path), signal });
    return null;
  }
  return keepChunks({
    store,
    key,
    vaultId,
    label,
    notes: notes.filter((n) => mayUse(n.path)).map((n) => ({ path: n.path, modified: Date.parse(n.modifiedAt), size: n.sizeKB })),
    read: async (path) => {
      signal.throwIfAborted();
      if (!mayUse(path)) throw new Error("This folder has just been left out.");
      return readWhole(engine, path).catch(() => null);
    },
    signal,
    onStep,
  });
}

export const startCopy = (vaultId: string) => saveSettings((now) => ({ copies: [...new Set([...now.copies, vaultId])] }));

/** Stops keeping one, and deletes what is there. */
export async function stopCopy(remote: Remote, vaultId: string): Promise<void> {
  saveSettings((now) => ({ copies: now.copies.filter((id) => id !== vaultId) }));
  await inTurn(vaultId, () => dropChunks(new LockedItems(remote, "chunk"), vaultId));
}
