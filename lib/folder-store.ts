/**
 * Keeps the folders that were opened, so that nobody has to choose one again. Only
 * Chrome and Edge can do that. It is the only thing askvault keeps in the browser
 * besides the layout, and a folder kept here still needs permission to be read.
 */

const DB = "askvault-folder";
const STORE = "folders";
const KEY = "opened";

export interface KeptFolder {
  vaultId: string;
  handle: FileSystemDirectoryHandle;
  openedAt: number;
}

async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? req.error);
    });
  } finally {
    db.close();
  }
}

/** The last one opened comes first. */
export const keptFolders = async (): Promise<KeptFolder[]> => (await withStore<KeptFolder[] | undefined>("readonly", (store) => store.get(KEY))) ?? [];

/** The last one of these vaults. Somebody else who uses this browser can have opened the others. */
export const lastFolder = async (vaults: { id: string }[]): Promise<KeptFolder | null> => (await keptFolders()).find((kept) => vaults.some((v) => v.id === kept.vaultId)) ?? null;

const isSame = (a: FileSystemDirectoryHandle, b: FileSystemDirectoryHandle) => a.isSameEntry(b).catch(() => false);

/** The vault that this very folder was opened as before, or null. */
export async function vaultIn(handle: FileSystemDirectoryHandle): Promise<string | null> {
  for (const kept of await keptFolders()) if (await isSame(kept.handle, handle)) return kept.vaultId;
  return null;
}

export async function keepFolder(vaultId: string, handle: FileSystemDirectoryHandle): Promise<void> {
  const others: KeptFolder[] = [];
  for (const kept of await keptFolders()) if (kept.vaultId !== vaultId && !(await isSame(kept.handle, handle))) others.push(kept);
  await withStore("readwrite", (store) => store.put([{ vaultId, handle, openedAt: Date.now() }, ...others], KEY));
}

export const forgetFolders = (): Promise<void> => withStore("readwrite", (store) => store.delete(KEY));

/** Whether the folder may be read. With `prompt` the browser asks, which needs a click. It is never asked for writing. */
export async function ensureReadPermission(handle: FileSystemDirectoryHandle, { prompt = false } = {}): Promise<boolean> {
  const opts: FileSystemHandlePermissionDescriptor = { mode: "read" };
  if ((await handle.queryPermission?.(opts)) === "granted") return true;
  return prompt && (await handle.requestPermission?.(opts)) === "granted";
}
