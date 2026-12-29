/**
 * What the askvault from before accounts left in this browser. Nothing of it is
 * used any more. It can be saved as a file, which Settings can read, and deleted.
 */

const DB = "askvault";
const LAYOUT = "askvault.layout.v1"; // still in use
const KEY = "askvault.keyBlob";
const PROMPTS = "askvault.prompts.v1";

export interface OldData {
  chats: number;
  reports: number;
  /** That the person wrote. */
  prompts: number;
  /** The key, encrypted with the old passphrase. */
  key: boolean;
}

const oldNames = () => Object.keys(localStorage).filter((name) => name.startsWith("askvault.") && name !== LAYOUT);

/** What was saved under a name, or null when it isn't what askvault writes. */
function valueOf(name: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(name) ?? "null");
  } catch {
    return localStorage.getItem(name);
  }
}

async function open(): Promise<IDBDatabase | null> {
  // opening one that isn't there would make it
  const all = await indexedDB.databases?.().catch(() => null);
  if (!all?.some((d) => d.name === DB)) return null;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function read<T>(store: string, ask: (s: IDBObjectStore) => IDBRequest<T>, none: T): Promise<T> {
  const db = await open();
  if (!db) return none;
  try {
    if (!db.objectStoreNames.contains(store)) return none;
    return await new Promise<T>((resolve, reject) => {
      const req = ask(db.transaction(store, "readonly").objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** Null when there is nothing left of it. */
export async function oldData(): Promise<OldData | null> {
  const [chats, reports] = await Promise.all([read("chats", (s) => s.count(), 0), read("reports", (s) => s.count(), 0)]);
  const names = oldNames();
  const { own } = Object(valueOf(PROMPTS)) as { own?: unknown };
  return chats || reports || names.length ? { chats, reports, prompts: Array.isArray(own) ? own.length : 0, key: names.includes(KEY) } : null;
}

/** In the shape that Import in Settings reads. It takes chats and reports. The prompts and settings are in it so that nothing is lost, and the key isn't. */
export async function oldBackup(): Promise<object> {
  const [chats, reports] = await Promise.all([read<unknown[]>("chats", (s) => s.getAll(), []), read<{ state?: string }[]>("reports", (s) => s.getAll(), [])]);
  const settings = Object.fromEntries(oldNames().filter((name) => name !== KEY).map((name) => [name, valueOf(name)]));
  return { app: "askvault", version: 1, exportedAt: new Date().toISOString(), chats, reports: reports.map((r) => (r.state === "running" ? { ...r, state: "paused" } : r)), settings };
}

/** Deletes all of it: chats, reports, the key, settings, and the index with the text of the notes. */
export async function deleteOldData(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("askvault is still open in another tab. Close it there, then try again."));
  });
  await deleteIndex();
  // last, because these show that something is left when one of the others didn't go
  for (const name of oldNames()) localStorage.removeItem(name);
}

/** One folder for each vault, named "askvault-index-" and its id. */
async function deleteIndex(): Promise<void> {
  const root = await navigator.storage?.getDirectory?.().catch(() => null);
  if (!root) return;
  const names: string[] = [];
  for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) if (name.startsWith("askvault")) names.push(name);
  for (const name of names) await root.removeEntry(name, { recursive: true });
}
