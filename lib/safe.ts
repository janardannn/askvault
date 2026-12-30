/** The passphrase in use, and the passkeys that can stand in for it: setting them up, opening and closing the lock, and what lies behind it. */

import { dropChunks } from "./chunks";
import { CantOpen, changePassphrase, forPasskey, isLockedKey, makeLock, openLock, openWithSecret, passkeysIn, tooWeak, type LockedKey, type PasskeyLock } from "./lock";
import { dropKept, keepChoice, keepOpen, keepPasskeyHere, keptKey, passkeyHere } from "./lock-store";
import { ChangedElsewhere, LockedItems } from "./locked-items";
import { dropChats, forgetLocked } from "./locked-remote";
import { Memory } from "./memory/memory";
import { AlreadyHere, askPasskey, deviceHere, forgetPasskey, makePasskey } from "./passkey";
import type { Remote } from "./remote";

const ID = "key";
const PASSKEYS = "passkeys";
const NONE: PasskeyLock[] = [];
const TRIES = 4;

export type SafeState =
  /** Not asked yet. */
  | { is: "unknown" }
  /** No passphrase was ever set. */
  | { is: "none" }
  | { is: "closed" }
  /** `lock` says which one it is, see LockedKey. */
  | { is: "open"; key: CryptoKey; lock: string };

/** Undefined when it is damaged. */
function lockIn(text: string | null): LockedKey | null | undefined {
  if (text === null) return null;
  try {
    const saved: unknown = JSON.parse(text);
    return isLockedKey(saved) ? saved : undefined;
  } catch {
    return undefined;
  }
}

export class Safe {
  state: SafeState = { is: "unknown" };
  /** What opens it besides the passphrase, on any device. Another list whenever something changed. */
  passkeys = NONE;
  /** The one of them that this browser used last. */
  here: string | null = null;
  /** What was saved about the passphrase can't be read, so nothing opens it. */
  isDamaged = false;
  private saved: LockedKey | null = null;
  private items: LockedItems;
  private listeners = new Set<() => void>();

  constructor(
    private remote: Remote,
    /** The account, so that nobody else's key is used in a shared browser. */
    private person: string,
    /** Fewer only in tests. */
    private rounds?: number,
  ) {
    this.items = new LockedItems(remote, "lock");
  }
  onChange = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  };
  private set(state: SafeState) {
    this.state = state;
    this.tell();
  }
  private tell() {
    for (const cb of this.listeners) cb();
  }
  private async read() {
    const [text, passkeys, here] = await Promise.all([
      this.items.get(ID),
      this.items.get(PASSKEYS).catch(() => null), // the passphrase works without them
      passkeyHere(),
    ]);
    const saved = lockIn(text);
    this.isDamaged = saved === undefined;
    if (saved === undefined) throw new Error("What askvault saved about your passphrase is damaged, so it can’t open anything any more. Start over to set a new one.");
    this.saved = saved;
    this.takePasskeys(passkeys, here);
  }
  private takePasskeys(text: string | null, here = this.here) {
    const list = this.saved ? passkeysIn(text, this.saved.id) : NONE;
    if (JSON.stringify(list) !== JSON.stringify(this.passkeys)) this.passkeys = list.length ? list : NONE;
    this.here = this.passkeys.some((p) => p.id === here) ? here : null;
  }

  /** Finds out whether there is a passphrase, and opens it when this browser was told to keep it open. */
  async look(): Promise<SafeState> {
    await this.read();
    const key = this.saved && (await keptKey(this.person, this.saved.salt));
    this.set(key ? { is: "open", key, lock: this.saved!.id } : { is: this.saved ? "closed" : "none" });
    return this.state;
  }

  /**
   * False when somebody started over on another device. What the open key locks could then never be opened
   * again, so nothing may be saved with it any more, and the new passphrase is asked for.
   */
  async isCurrent(): Promise<boolean> {
    const opened = this.state.is === "open" ? this.state.lock : this.saved?.id;
    await this.read();
    if (this.saved?.id === opened) return true;
    await this.look();
    return false;
  }

  /** `minutes` is how long this browser keeps it open. 0 is until the page is closed. */
  async create(passphrase: string, minutes: number): Promise<void> {
    const why = tooWeak(passphrase);
    if (why) throw new Error(why);
    const { saved, key } = await makeLock(passphrase, this.rounds);
    try {
      await this.items.save(ID, JSON.stringify(saved));
    } catch (err) {
      if (!(err instanceof ChangedElsewhere)) throw err;
      await this.look(); // never over another one, or what is behind it would be lost
      throw new Error("A passphrase was set on another device in the meantime. Enter that one.");
    }
    this.saved = saved;
    await this.keep(key, saved.salt, minutes);
    this.set({ is: "open", key, lock: saved.id });
  }

  private async keep(key: CryptoKey, salt: string, minutes: number) {
    if (minutes > 0) await keepOpen(key, this.person, salt, minutes);
    else await dropKept();
    await keepChoice(minutes);
  }

  /** Rejects with WrongPassphrase. */
  async open(passphrase: string, minutes: number): Promise<void> {
    await this.read(); // it may have been changed elsewhere
    if (!this.saved) return this.set({ is: "none" });
    const key = await openLock(passphrase, this.saved);
    await this.keep(key, this.saved.salt, minutes);
    this.set({ is: "open", key, lock: this.saved.id });
  }

  /** Leaves an open lock as it is, unless there is another one by now. */
  private reopen(key: CryptoKey, lock: string) {
    if (this.state.is !== "open" || this.state.lock !== lock) this.set({ is: "open", key, lock });
  }

  /** Makes sure that it is the person who is there, also while it is open. Rejects with WrongPassphrase. */
  async prove(passphrase: string): Promise<void> {
    await this.read();
    if (!this.saved) return this.set({ is: "none" });
    const key = await openLock(passphrase, this.saved);
    this.reopen(key, this.saved.id);
  }

  // ---- passkeys ----------------------------------------------------------------

  /** Has the browser ask for the fingerprint. Before anything else, since browsers only allow that right after a click. */
  private async askHere() {
    const { saved, passkeys } = this;
    if (!saved || !passkeys.length) throw new CantOpen();
    const { id, secret } = await askPasskey(passkeys, saved.id);
    const chosen = passkeys.find((p) => p.id === id);
    if (!chosen) throw new CantOpen();
    await this.read();
    if (this.saved?.id !== saved.id || !this.passkeys.some((p) => p.id === id)) {
      await dropKept();
      this.set({ is: this.saved ? "closed" : "none" });
      throw new Error("This passkey was removed on another device. Use your passphrase.");
    }
    this.here = id;
    await keepPasskeyHere(id);
    return { secret, saved: chosen };
  }
  /** Rejects with NotDone when the person closed it. */
  async openWithPasskey(minutes: number): Promise<void> {
    const { secret, saved } = await this.askHere();
    const key = await openWithSecret(secret, saved);
    await this.keep(key, this.saved!.salt, minutes);
    this.set({ is: "open", key, lock: saved.lock });
  }
  async proveWithPasskey(): Promise<void> {
    const { secret, saved } = await this.askHere();
    const key = await openWithSecret(secret, saved);
    this.reopen(key, saved.lock);
  }

  /** Needs the passphrase, since an open key can't be read. Rejects with WrongPassphrase, and with NotDone when the person closed it. */
  async addPasskey(passphrase: string): Promise<void> {
    await this.read();
    const { saved } = this;
    if (!saved) return this.set({ is: "none" });
    const lockFor = await forPasskey(passphrase, saved);
    const made = await makePasskey({ person: this.person, lock: saved.id, known: this.passkeys }).catch((err) => {
      if (!(err instanceof AlreadyHere)) throw err;
      return askPasskey(this.passkeys, saved.id); // the same account of a password manager, on another device
    });
    const before = this.passkeys.find((p) => p.id === made.id);
    const next: PasskeyLock = { name: deviceHere(), at: Date.now(), ...before, ...(made.transports?.length && { transports: made.transports }), ...(await lockFor(made)) };
    await this.savePasskeys((list) => [...list.filter((p) => p.id !== next.id), next]);
    this.here = next.id;
    await keepPasskeyHere(next.id);
    this.tell();
  }
  async removePasskey(id: string): Promise<void> {
    const isHere = this.here === id;
    await this.savePasskeys((list) => list.filter((p) => p.id !== id));
    forgetPasskey(id);
    if (isHere) await keepPasskeyHere(null);
    this.tell();
  }
  private async savePasskeys(change: (list: PasskeyLock[]) => PasskeyLock[]) {
    const lock = this.saved!.id;
    for (let tries = 1; ; tries++) {
      const text = JSON.stringify({ v: 1, list: change(passkeysIn(await this.items.get(PASSKEYS), lock)) });
      try {
        await this.items.save(PASSKEYS, text);
        return this.takePasskeys(text);
      } catch (err) {
        if (!(err instanceof ChangedElsewhere) || tries === TRIES) throw err;
      }
    }
  }

  /** Without `now` a passkey says who it is, so that one that was forgotten can be changed. Rejects with WrongPassphrase or NotDone. */
  async change(now: string | null, next: string): Promise<void> {
    const why = tooWeak(next);
    if (why) throw new Error(why);
    const passkey = now === null ? await this.askHere() : null;
    if (!passkey) await this.read();
    if (!this.saved) return this.set({ is: "none" });
    const saved = await changePassphrase(passkey ?? now!, next, this.saved, this.rounds);
    await this.items.save(ID, JSON.stringify(saved));
    this.saved = saved;
    await dropKept(); // it belongs to the one before
  }

  /** Forgets the open key here. */
  async close(): Promise<void> {
    await dropKept();
    if (this.state.is === "open") this.set({ is: "closed" });
  }

  /** For a passphrase that was forgotten. Deletes everything that is locked with it, for good. */
  async startOver(): Promise<void> {
    await dropKept();
    // the lock last: if this stops halfway, it can be done again
    await dropChats(this.remote);
    await forgetLocked(this.remote);
    await dropChunks(new LockedItems(this.remote, "chunk"));
    await Memory.remove(this.remote);
    await Promise.all([this.items.get(PASSKEYS), this.items.get(ID)]);
    await this.items.remove(PASSKEYS);
    await this.items.remove(ID);
    await dropChats(this.remote).catch(() => {}); // another tab may have saved some until now, which nobody could open
    for (const { id } of this.passkeys) forgetPasskey(id);
    await keepPasskeyHere(null);
    this.saved = null;
    this.isDamaged = false;
    this.takePasskeys(null);
    this.set({ is: "none" });
  }
}
