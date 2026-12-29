/** What the old screens still keep in the browser: the encrypted key and the choice of model. It goes when they do. */

import { AUTO_FREE } from "./catalog";
import type { EncryptedBlob } from "./crypto";
import { DB_NAME } from "./db";
import { forgetFolders } from "./folder-store";

const KEY_BLOB = "askvault.keyBlob";
const MODEL_PREF = "askvault.model";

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
  await forgetFolders().catch(() => {});
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  // earlier versions kept the search index in the browser's private file storage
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
