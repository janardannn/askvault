/**
 * Local persistence — all on the user's machine, nothing server-side.
 *
 * - The encrypted API key blob + model preference live in localStorage.
 * - The picked vault's directory handle lives in IndexedDB (handles are
 *   structured-cloneable, so they survive reloads — the browser only re-asks
 *   for permission, not for the folder choice).
 */

import { AUTO_FREE } from "./catalog";
import type { EncryptedBlob } from "./crypto";
import { DB_NAME, openDb, HANDLES_STORE } from "./db";
import { excludedIn, followOthers, getSettings, hasFollowed } from "./settings";
import { canStillRead, isSameName, mayHaveFolder } from "./vault-browser";

const KEY_BLOB = "askvault.keyBlob";
const MODEL_PREF = "askvault.model";
const VAULT_LABEL = "askvault.vaultLabel";

export const DEFAULT_MODEL = AUTO_FREE;
// the old built-in default, since removed from OpenRouter
const RETIRED_DEFAULT = "openai/gpt-oss-120b:free";

// ---- localStorage: encrypted key + prefs ----------------------------------

export function saveKeyBlob(blob: EncryptedBlob): void {
  localStorage.setItem(KEY_BLOB, JSON.stringify(blob));
}

export function loadKeyBlob(): EncryptedBlob | null {
  const raw = localStorage.getItem(KEY_BLOB);
  return raw ? (JSON.parse(raw) as EncryptedBlob) : null;
}

export function clearKey(): void {
  localStorage.removeItem(KEY_BLOB);
}

/** Everything askvault has saved in this browser. Never touches the vault. */
export async function removeEverything(): Promise<void> {
  for (const key of Object.keys(localStorage))
    if (key.startsWith("askvault.")) localStorage.removeItem(key);
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  // the search index lives in the browser's private file storage
  const files = await navigator.storage?.getDirectory?.().catch(() => null);
  if (!files) return;
  // @ts-expect-error - async iteration isn't in TS's DOM types yet
  for await (const name of files.keys())
    await files.removeEntry(name, { recursive: true }).catch(() => {});
}

export function saveModel(model: string): void {
  localStorage.setItem(MODEL_PREF, model);
}

export function loadModel(): string {
  const saved = localStorage.getItem(MODEL_PREF);
  return !saved || saved === RETIRED_DEFAULT ? DEFAULT_MODEL : saved;
}

export function saveVaultLabel(label: string): void {
  localStorage.setItem(VAULT_LABEL, label);
}

export function loadVaultLabel(): string | null {
  return localStorage.getItem(VAULT_LABEL);
}

// ---- IndexedDB: directory handle ------------------------------------------

const STORE_NAME = HANDLES_STORE;
const HANDLE_KEY = "vault";

export async function saveVaultHandle(
  handle: FileSystemDirectoryHandle,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadVaultHandle(): Promise<FileSystemDirectoryHandle | null> {
  const db = await openDb();
  const handle = await new Promise<FileSystemDirectoryHandle | null>(
    (resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
      req.onsuccess = () =>
        resolve((req.result as FileSystemDirectoryHandle) ?? null);
      req.onerror = () => reject(req.error);
    },
  );
  db.close();
  return handle;
}

interface Saved {
  id: string;
  handle: FileSystemDirectoryHandle;
}

/**
 * A vault may be another one of these that was renamed, moved or copied, and
 * Chrome doesn't tell. So a folder that is left out of any of them is left out
 * here too, unless it clearly belongs to a different vault. One folder too many
 * only needs a click. One too few would be sent.
 */
async function followLeftOut(id: string, handle: FileSystemDirectoryHandle, known: Saved[]): Promise<void> {
  const isNew = !known.some((v) => v.id === id);
  const found: { from: string; folder: string }[] = [];
  for (const v of known) {
    const folders = excludedIn(getSettings(), v.id).filter((f) => !hasFollowed(getSettings(), id, v.id, f));
    if (v.id === id || !folders.length) continue;
    const there = await canStillRead(v.handle);
    const sameName = isSameName(v.handle.name, handle.name);
    for (const folder of folders) {
      // both have it at the same time, so they are two vaults. A name in other capitals can still be the same folder
      if (there && !sameName && (await mayHaveFolder(v.handle, folder))) continue;
      // a vault that is still being copied may get the folder later
      if ((isNew && (!there || sameName)) || (await mayHaveFolder(handle, folder))) found.push({ from: v.id, folder });
    }
  }
  followOthers(id, found);
}

/**
 * A stable id for a vault folder, so each vault has its own index and picking
 * the same folder again finds it.
 */
export async function rememberVault(handle: FileSystemDirectoryHandle): Promise<string> {
  const db = await openDb();
  const known = await new Promise<Saved[]>((resolve, reject) => {
    const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get("vaults");
    req.onsuccess = () => resolve((req.result as Saved[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  let id: string | null = null;
  // the check can fail for a folder that is gone
  for (const v of known) if (await v.handle.isSameEntry(handle).catch(() => false)) id = v.id;
  const isNew = !id;
  id ??= crypto.randomUUID();
  // before a new vault is saved, or closing the tab in between would lose the list
  await followLeftOut(id, handle, known);
  if (isNew) {
    const next = [...known, { id, handle }];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(next, "vaults");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  db.close();
  return id;
}

// ---- permissions -----------------------------------------------------------

/** Ensure we have READ (never write) permission on the vault folder. */
export async function ensureReadPermission(
  handle: FileSystemDirectoryHandle,
  { prompt = false } = {},
): Promise<boolean> {
  const opts: FileSystemHandlePermissionDescriptor = { mode: "read" };
  if ((await handle.queryPermission?.(opts)) === "granted") return true;
  if (prompt && (await handle.requestPermission?.(opts)) === "granted")
    return true;
  return false;
}
