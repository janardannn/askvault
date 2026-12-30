/**
 * The passphrase lock around chats, chunks and memory. A random key does the locking,
 * and the passphrase only locks that key, so a new passphrase changes one item.
 * Neither the passphrase nor the open key ever leaves the browser. A passkey
 * can lock that same key once more, with a secret that only the device can tell.
 */

/** Saved as the item `lock/key`. Useless without the passphrase. */
export interface LockedKey {
  v: 1;
  /** Random. A new passphrase keeps it, and starting over makes another, so it tells whether an open key still belongs to this lock. */
  id: string;
  salt: string;
  rounds: number;
  iv: string;
  key: string;
}

export const SHORTEST_PASSPHRASE = 10;
/** Why a new passphrase can't be used, or null. Whoever has the database can try as many as they like. */
export function tooWeak(passphrase: string): string | null {
  if (passphrase.length < SHORTEST_PASSPHRASE) return `Use at least ${SHORTEST_PASSPHRASE} characters. A few words in a row are easy to remember.`;
  if (/^[\d\s.,/-]+$/.test(passphrase)) return "Numbers alone are easy to guess. Use a few words in a row.";
  if (new Set(passphrase.toLowerCase()).size < 5) return "This is easy to guess. Use a few words in a row.";
  return null;
}
const ROUNDS = 600_000;

export class WrongPassphrase extends Error {
  constructor() {
    super("That passphrase isn’t right.");
    this.name = "WrongPassphrase";
  }
}
/** Something that was locked can't be opened: it is damaged, or was locked with another key. */
export class CantOpen extends Error {
  constructor() {
    super("This couldn’t be opened with your passphrase.");
    this.name = "CantOpen";
  }
}

const enc = new TextEncoder();
const bytes = (text: string) => enc.encode(text) as Uint8Array<ArrayBuffer>;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function toBase64(data: Uint8Array): string {
  let out = "";
  for (let i = 0; i < data.length; i += 0x8000) out += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(out);
}
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The same letters can be typed in two ways, on a Mac and on Windows. */
const same = (passphrase: string) => passphrase.normalize("NFKC");

async function fromPassphrase(passphrase: string, salt: Uint8Array<ArrayBuffer>, rounds: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", bytes(same(passphrase)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const KEY_NAME = bytes("askvault/lock/key");

async function lockKey(id: string, raw: Uint8Array<ArrayBuffer>, passphrase: string, rounds: number): Promise<LockedKey> {
  const [salt, iv] = [random(16), random(12)];
  const key = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: KEY_NAME }, await fromPassphrase(passphrase, salt, rounds), raw);
  return { v: 1, id, salt: toBase64(salt), rounds, iv: toBase64(iv), key: toBase64(new Uint8Array(key)) };
}
async function rawKey(passphrase: string, saved: LockedKey): Promise<Uint8Array<ArrayBuffer>> {
  // a wrong number here could only come from someone who wants the browser to hang, or the lock to be weak
  if (!(saved.rounds >= 100_000 && saved.rounds <= 5_000_000)) throw new CantOpen();
  const key = await fromPassphrase(passphrase, fromBase64(saved.salt), saved.rounds);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(saved.iv), additionalData: KEY_NAME }, key, fromBase64(saved.key)));
  } catch {
    throw new WrongPassphrase();
  }
}
/** Scripts can use it, but not read it. */
const usable = (raw: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

export async function makeLock(passphrase: string, rounds = ROUNDS): Promise<{ saved: LockedKey; key: CryptoKey }> {
  const raw = random(32);
  return { saved: await lockKey(crypto.randomUUID(), raw, passphrase, rounds), key: await usable(raw) };
}
export const openLock = async (passphrase: string, saved: LockedKey): Promise<CryptoKey> => usable(await rawKey(passphrase, saved));

/** The same key behind a new passphrase, so nothing else has to be locked again. `now` can be the passkey in place of the passphrase. */
export const changePassphrase = async (now: string | { secret: Uint8Array<ArrayBuffer>; saved: PasskeyLock }, next: string, saved: LockedKey, rounds = ROUNDS): Promise<LockedKey> =>
  lockKey(saved.id, await (typeof now === "string" ? rawKey(now, saved) : rawFromSecret(now.secret, now.saved)), next, rounds);

// ---- passkeys -----------------------------------------------------------------

/** The key once more, locked with the secret of a passkey. Saved in the item `lock/passkeys`. */
export interface PasskeyLock {
  /** The passkey, as browsers name it. */
  id: string;
  /** The lock it opens, see LockedKey. */
  lock: string;
  /** The kind of device it was made on. */
  name: string;
  at: number;
  transports?: string[];
  iv: string;
  key: string;
}
async function fromSecret(secret: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: bytes("askvault/lock/passkey") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const passkeyName = ({ id, lock }: Pick<PasskeyLock, "id" | "lock">) => bytes(`askvault/lock/passkey/${lock}/${id}`);

/** Rejects with WrongPassphrase right away. What comes back locks the key for a passkey, which can be made after that. */
export async function forPasskey(passphrase: string, saved: LockedKey): Promise<(made: { id: string; secret: Uint8Array<ArrayBuffer> }) => Promise<Pick<PasskeyLock, "id" | "lock" | "iv" | "key">>> {
  const raw = await rawKey(passphrase, saved);
  return async ({ id, secret }) => {
    const iv = random(12);
    const lock = saved.id;
    const key = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: passkeyName({ id, lock }) }, await fromSecret(secret), raw);
    return { id, lock, iv: toBase64(iv), key: toBase64(new Uint8Array(key)) };
  };
}
async function rawFromSecret(secret: Uint8Array<ArrayBuffer>, saved: PasskeyLock): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(saved.iv), additionalData: passkeyName(saved) }, await fromSecret(secret), fromBase64(saved.key)));
  } catch {
    throw new CantOpen();
  }
}
export const openWithSecret = async (secret: Uint8Array<ArrayBuffer>, saved: PasskeyLock): Promise<CryptoKey> => usable(await rawFromSecret(secret, saved));
/** The ones that open this lock. Whatever else is saved there is left out. */
export function passkeysIn(text: string | null, lock: string): PasskeyLock[] {
  try {
    const { list } = JSON.parse(text ?? "{}") as { list?: unknown };
    const isOne = (x: Partial<PasskeyLock> | null) => [x?.id, x?.name, x?.iv, x?.key].every((v) => typeof v === "string" && v) && typeof x!.at === "number" && x!.lock === lock;
    return Array.isArray(list) ? (list.filter(isOne) as PasskeyLock[]) : [];
  } catch {
    return [];
  }
}

export function isLockedKey(value: unknown): value is LockedKey {
  const { v, id, salt, rounds, iv, key } = (value ?? {}) as Partial<LockedKey>;
  return v === 1 && typeof rounds === "number" && [id, salt, iv, key].every((x) => typeof x === "string" && x.length > 0);
}

// ---- locking things -----------------------------------------------------------

const through = async (data: BodyInit, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Response(data).body!.pipeThrough(stream as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)).arrayBuffer());

/** `name` is where it is kept, such as "chunk/3f2a". Nothing can be put in another one's place. */
export async function seal(key: CryptoKey, name: string, value: unknown): Promise<string> {
  const iv = random(12);
  const small = await through(JSON.stringify(value), new CompressionStream("gzip"));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes(`askvault/${name}`) }, key, small));
  const all = new Uint8Array(iv.length + locked.length);
  all.set(iv);
  all.set(locked, iv.length);
  return toBase64(all);
}
export async function unseal<T>(key: CryptoKey, name: string, sealed: unknown): Promise<T> {
  try {
    const all = fromBase64(sealed as string);
    const small = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.subarray(0, 12), additionalData: bytes(`askvault/${name}`) }, key, all.subarray(12));
    return JSON.parse(new TextDecoder().decode(await through(small, new DecompressionStream("gzip"))));
  } catch {
    throw new CantOpen();
  }
}
