/**
 * The copy of the notes in the person's own database, locked with their
 * passphrase. It is kept like the folder while that is open, and it stands in
 * for the folder in browsers that can't read it.
 */

import { dropChunks, keepChunks, openChunks, type Kept } from "./chunks";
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

/** Makes the copy the same as the folder. Never holds anything from a folder that is left out, whatever `notes` says. */
export async function keepCopy(opts: { remote: Remote; key: CryptoKey; vaultId: string; label: string; notes: NoteMeta[]; engine: Engine; signal: AbortSignal; onStep?: (done: number, total: number) => void }): Promise<Kept> {
  const { remote, key, vaultId, label, notes, engine, signal, onStep } = opts;
  const mayUse = (path: string) => !isLeftOut(path, excludedIn(getSettings(), vaultId));
  return keepChunks({
    store: new LockedItems(remote, "chunk"),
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
  await dropChunks(new LockedItems(remote, "chunk"), vaultId);
}
