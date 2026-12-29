/** The passphrase in use: setting it up, opening and closing it, and what lies behind it. */

import { dropChunks } from "./chunks";
import { changePassphrase, isLockedKey, makeLock, openLock, SHORTEST_PASSPHRASE, type LockedKey } from "./lock";
import { dropKept, keepOpen, keptKey } from "./lock-store";
import { ChangedElsewhere, LockedItems } from "./locked-items";
import { Memory } from "./memory/memory";
import type { Remote } from "./remote";

const ID = "key";

export type SafeState =
  /** Not asked yet. */
  | { is: "unknown" }
  /** No passphrase was ever set. */
  | { is: "none" }
  | { is: "closed" }
  | { is: "open"; key: CryptoKey };

export class Safe {
  state: SafeState = { is: "unknown" };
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
    for (const cb of this.listeners) cb();
  }
  private async read() {
    const text = await this.items.get(ID);
    const saved: unknown = text === null ? null : JSON.parse(text);
    if (saved !== null && !isLockedKey(saved)) throw new Error("What askvault saved about your passphrase is damaged. “Start over” in Settings, Passphrase sets a new one.");
    this.saved = saved;
  }

  /** Finds out whether there is a passphrase, and opens it when this browser was told to keep it open. */
  async look(): Promise<SafeState> {
    await this.read();
    const key = this.saved && (await keptKey(this.person, this.saved.salt));
    this.set(key ? { is: "open", key } : { is: this.saved ? "closed" : "none" });
    return this.state;
  }

  async create(passphrase: string, keep: boolean): Promise<void> {
    if (passphrase.length < SHORTEST_PASSPHRASE) throw new Error(`Use at least ${SHORTEST_PASSPHRASE} characters. A few words in a row are easy to remember.`);
    const { saved, key } = await makeLock(passphrase, this.rounds);
    try {
      await this.items.save(ID, JSON.stringify(saved));
    } catch (err) {
      if (!(err instanceof ChangedElsewhere)) throw err;
      await this.look(); // never over another one, or what is behind it would be lost
      throw new Error("A passphrase was set on another device in the meantime. Enter that one.");
    }
    this.saved = saved;
    if (keep) await keepOpen(key, this.person, saved.salt);
    this.set({ is: "open", key });
  }

  /** Rejects with WrongPassphrase. */
  async open(passphrase: string, keep: boolean): Promise<void> {
    await this.read(); // it may have been changed elsewhere
    if (!this.saved) return this.set({ is: "none" });
    const key = await openLock(passphrase, this.saved);
    if (keep) await keepOpen(key, this.person, this.saved.salt);
    this.set({ is: "open", key });
  }

  async change(now: string, next: string): Promise<void> {
    if (next.length < SHORTEST_PASSPHRASE) throw new Error(`Use at least ${SHORTEST_PASSPHRASE} characters. A few words in a row are easy to remember.`);
    await this.read();
    if (!this.saved) return this.set({ is: "none" });
    const saved = await changePassphrase(now, next, this.saved, this.rounds);
    await this.items.save(ID, JSON.stringify(saved));
    this.saved = saved;
    await dropKept(); // it belongs to the one before
  }

  /** Forgets the open key here. */
  async close(): Promise<void> {
    await dropKept();
    if (this.state.is === "open") this.set({ is: "closed" });
  }

  /** For a passphrase that was forgotten. Deletes the chunks and the memory with it, for good. */
  async startOver(): Promise<void> {
    await dropKept();
    // the lock last: if this stops halfway, it can be done again
    await dropChunks(new LockedItems(this.remote, "chunk"));
    await Memory.remove(this.remote);
    await this.items.get(ID);
    await this.items.remove(ID);
    this.saved = null;
    this.set({ is: "none" });
  }
}
