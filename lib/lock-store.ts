/** Keeps the open lock in this browser for as long as the person wants, if at all. Scripts can use the key, but not read it. */

const NAME = "askvault-lock";
const STORE = "lock";
const CHOICE = "choice";
const PASSKEY = "passkey";
const MINUTE = 60_000;

interface Kept {
  key: CryptoKey;
  /** The account it belongs to. */
  person: string;
  /** The lock it opens, so that a new one isn't opened with an old key. */
  salt: string;
  until: number;
}

async function use<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  if (typeof indexedDB === "undefined") return undefined;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const keepOpen = async (key: CryptoKey, person: string, salt: string, minutes: number, now = Date.now()): Promise<void> =>
  void (await use("readwrite", (s) => s.put({ key, person, salt, until: now + minutes * MINUTE } satisfies Kept, STORE)));

/** How long it was kept the last time, in minutes, to offer the same again. It belongs to this browser: a shared one needs another choice than the one at home. */
export const lastChoice = async (): Promise<number> => {
  const minutes: unknown = await use("readonly", (s) => s.get(CHOICE)).catch(() => 0);
  return typeof minutes === "number" ? minutes : 0;
};
export const keepChoice = async (minutes: number): Promise<void> => void (await use("readwrite", (s) => s.put(minutes, CHOICE)).catch(() => {}));

/** Null when there is none, it is too old, or it is somebody else's. */
export async function keptKey(person: string, salt: string, now = Date.now()): Promise<CryptoKey | null> {
  const kept = (await use("readonly", (s) => s.get(STORE)).catch(() => undefined)) as Kept | undefined;
  if (!kept) return null;
  if (kept.person === person && kept.salt === salt && kept.until > now) return kept.key;
  await dropKept();
  return null;
}
export const dropKept = async (): Promise<void> => void (await use("readwrite", (s) => s.delete(STORE)).catch(() => {}));

/** The passkey that was made or used in this browser last. Others can be on other devices. */
export const passkeyHere = async (): Promise<string | null> => {
  const id: unknown = await use("readonly", (s) => s.get(PASSKEY)).catch(() => null);
  return typeof id === "string" ? id : null;
};
export const keepPasskeyHere = async (id: string | null): Promise<void> =>
  void (await (id === null ? use("readwrite", (s) => s.delete(PASSKEY)) : use("readwrite", (s) => s.put(id, PASSKEY))).catch(() => {}));
