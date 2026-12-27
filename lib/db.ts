/** The app's IndexedDB: folder handles, chats, reports, deletions and small saved values. */

export const DB_NAME = "askvault";
const DB_VERSION = 3;

export const HANDLES_STORE = "handles";
export const CHATS_STORE = "chats";
export const REPORTS_STORE = "reports";
export const DELETIONS_STORE = "deletions";
export const STATE_STORE = "state";

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const add = (name: string, options?: IDBObjectStoreParameters) => {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, options);
      };
      add(HANDLES_STORE);
      add(CHATS_STORE, { keyPath: "id" });
      add(REPORTS_STORE, { keyPath: "id" });
      add(DELETIONS_STORE, { keyPath: ["kind", "id"] });
      add(STATE_STORE);
    };
    req.onsuccess = () => {
      // don't hold up a newer version of the app opening in another tab
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Run one transaction and wait until it is saved. Resolves with the result of
 * the request `work` returns, if it returns one.
 */
export async function transact<T = void>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const req = work(tx);
      tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// ---- small saved values -----------------------------------------------------

export function readState<T>(key: string): Promise<T | undefined> {
  return transact<T>([STATE_STORE], "readonly", (tx) => tx.objectStore(STATE_STORE).get(key));
}

/** Pass undefined to forget the value. */
export async function writeState(key: string, value: unknown): Promise<void> {
  await transact([STATE_STORE], "readwrite", (tx) => {
    const store = tx.objectStore(STATE_STORE);
    if (value === undefined) store.delete(key);
    else store.put(value, key);
  });
}

// ---- chats and reports ------------------------------------------------------

export type ItemKind = "chat" | "report";

/** Kept so a deletion can carry over to the user's folder, database and other devices. */
export interface Deletion {
  kind: ItemKind;
  id: string;
  at: number;
}

interface Item {
  id: string;
  updatedAt: number;
  editedAt?: number;
}

export const STORE_FOR: Record<ItemKind, string> = { chat: CHATS_STORE, report: REPORTS_STORE };

/** Renaming or pinning is an edit, but doesn't move a chat in the list, so it has its own time. */
export function editedAt(item: Omit<Item, "id">): number {
  return Math.max(item.updatedAt, item.editedAt ?? 0);
}

/** A time for a new edit: now, but always later than the ones before it, whatever the clock says. */
export function nextEdit(...previous: (number | undefined)[]): number {
  return Math.max(Date.now(), ...previous.map((at) => (at ?? 0) + 1));
}

/** Saves an item. If it was edited after being deleted, it is no longer deleted. */
export async function putItem(kind: ItemKind, item: Item, { announce = true } = {}): Promise<void> {
  await transact([STORE_FOR[kind], DELETIONS_STORE], "readwrite", (tx) => {
    tx.objectStore(STORE_FOR[kind]).put(item);
    const deletions = tx.objectStore(DELETIONS_STORE);
    const req = deletions.get([kind, item.id]);
    req.onsuccess = () => {
      const gone = req.result as Deletion | undefined;
      if (gone && gone.at < editedAt(item)) deletions.delete([kind, item.id]);
    };
  });
  if (announce) announceChange();
}

export async function deleteItem(kind: ItemKind, id: string): Promise<void> {
  await transact([STORE_FOR[kind], DELETIONS_STORE], "readwrite", (tx) => {
    const store = tx.objectStore(STORE_FOR[kind]);
    const req = store.get(id);
    req.onsuccess = () => {
      const item = req.result as Item | undefined;
      if (!item) return;
      store.delete(id);
      tx.objectStore(DELETIONS_STORE).put({ kind, id, at: nextEdit(editedAt(item)) } satisfies Deletion);
    };
  });
  announceChange();
}

export function listDeletions(): Promise<Deletion[]> {
  return transact<Deletion[]>([DELETIONS_STORE], "readonly", (tx) => tx.objectStore(DELETIONS_STORE).getAll());
}

export async function getDeletion(kind: ItemKind, id: string): Promise<Deletion | null> {
  const found = await transact<Deletion | undefined>([DELETIONS_STORE], "readonly", (tx) =>
    tx.objectStore(DELETIONS_STORE).get([kind, id]),
  );
  return found ?? null;
}

// ---- telling storage that something changed ---------------------------------

const listeners = new Set<() => void>();

/** Fires after a chat or report is saved or deleted in this tab. */
export function onLocalChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function announceChange() {
  listeners.forEach((l) => l());
}
