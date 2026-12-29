/**
 * The open memory. A change counts at once and is saved behind it. When another
 * device was quicker, its version is taken, and what isn't saved yet is done again on top.
 */

import { seal, unseal } from "../lock";
import { ChangedElsewhere, LockedItems } from "../locked-items";
import type { Remote } from "../remote";
import { apply, EMPTY, newNodeId, sound, takeBack, type Graph, type Origin, type Step } from "./graph";

const ID = "graph";
const NAME = "memory/graph";
const WAITS = [1_000, 2_000, 5_000, 10_000, 30_000];

type Change = (now: Graph) => Graph;

export class Memory {
  /** Never changed in place, so it can be compared. */
  graph: Graph = EMPTY;
  /** Why the latest changes aren't saved, in words. Null when all is well. */
  problem: string | null = null;
  private listeners = new Set<() => void>();
  private waiting: Change[] = [];
  private saving: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private closed = false;

  private constructor(
    private items: LockedItems,
    private key: CryptoKey,
    /** As it is on the server. */
    private there: Graph,
    private isCurrent: () => Promise<boolean>,
  ) {
    this.graph = there;
  }

  /**
   * Rejects with CantOpen when it was locked with another key, so that nothing is saved over it.
   * `isCurrent` says before each save whether this key is still the right one.
   */
  static async open(remote: Remote, key: CryptoKey, now = Date.now(), isCurrent = async () => true): Promise<Memory> {
    const items = new LockedItems(remote, "memory");
    const sealed = await items.get(ID);
    return new Memory(items, key, sealed === null ? { ...EMPTY, since: now } : sound(await unseal(key, NAME, sealed)), isCurrent);
  }

  /** Deletes it. The passphrase isn't needed. */
  static remove = (remote: Remote): Promise<void> => {
    const items = new LockedItems(remote, "memory");
    return items.get(ID).then((there) => (there === null ? undefined : items.remove(ID)));
  };

  onChange = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  };

  /** Returns the id under which the change can be taken back. Without `from` nobody has to hear of it, as with pinning. */
  steps(steps: Step[], from: Origin | null): string {
    const id = newNodeId();
    const now = Date.now();
    this.change((graph) => apply(graph, steps, from && { from, now, id }));
    return id;
  }
  takeBack = (learned: string) => this.change((graph) => takeBack(graph, learned));
  /** What was learned from up to here, and what that cost. */
  sawChat(chat: string, message: string, cost: number | null) {
    this.change((graph) => ({ ...graph, seen: { ...graph.seen, [chat]: message }, spent: graph.spent + (cost ?? 0) }));
  }
  paid = (cost: number | null) => cost && this.change((graph) => ({ ...graph, spent: graph.spent + cost }));
  /** For chats that are deleted. */
  forgetChats(ids: string[]) {
    if (!ids.some((id) => id in this.graph.seen)) return;
    this.change((graph) => ({ ...graph, seen: Object.fromEntries(Object.entries(graph.seen).filter(([id]) => !ids.includes(id))) }));
  }
  /** Deletes every entry, and what could bring one back. What was learned from stays known, so no chat is read again. */
  forgetAll() {
    const since = Date.now();
    this.change((graph) => ({ ...EMPTY, seen: graph.seen, spent: graph.spent, since }));
  }
  /** Another one in its place, such as from a file. */
  replace = (graph: Graph) => this.change((now) => ({ ...sound(graph), since: now.since }));

  /** Changes that are only here. */
  get unsaved(): number {
    return this.closed ? 0 : this.waiting.length;
  }

  private change(make: Change) {
    const next = make(this.graph);
    if (next === this.graph) return;
    this.waiting.push(make);
    this.show(next);
    void this.save();
  }
  private show(graph: Graph) {
    this.graph = graph;
    for (const cb of this.listeners) cb();
  }

  /** Resolves when nothing is waiting any more, or when it was closed. */
  save(): Promise<void> {
    return (this.saving ??= this.run().then(() => {
      this.saving = null;
      if (this.waiting.length && !this.closed) return this.save(); // it came just as the last one was done
    }));
  }
  /** Tries again now instead of later. */
  retry = () => this.wake?.();

  private async run() {
    for (let tries = 0; this.waiting.length && !this.closed; ) {
      const count = this.waiting.length;
      const next = this.waiting.reduce((graph, make) => make(graph), this.there);
      try {
        if (!(await this.isCurrent())) return this.close();
        await this.items.save(ID, await seal(this.key, NAME, next));
        this.there = next;
        this.waiting.splice(0, count);
        tries = 0;
        if (this.problem) {
          this.problem = null;
          this.show(this.graph);
        }
      } catch (err) {
        if (err instanceof ChangedElsewhere) {
          if (await this.takeOver(err.now.data)) continue;
          return this.giveUp();
        }
        this.problem = err instanceof Error ? err.message : "Your memory couldn’t be saved.";
        this.show(this.graph);
        const wait = WAITS[Math.min(tries++, WAITS.length - 1)];
        await new Promise<void>((done) => {
          const timer = setTimeout(done, wait);
          this.wake = () => (clearTimeout(timer), done());
        });
        this.wake = null;
      }
    }
  }

  /** Builds on what someone else saved. False when it can't be opened, which must not be saved over. */
  private async takeOver(sealed: string | null): Promise<boolean> {
    try {
      this.there = sealed === null ? { ...EMPTY, since: this.graph.since } : sound(await unseal(this.key, NAME, sealed));
    } catch {
      return false;
    }
    this.show(this.waiting.reduce((graph, make) => make(graph), this.there));
    return true;
  }

  /** Reads what other devices saved. */
  async refresh(): Promise<void> {
    if (this.saving) return this.saving; // which finds out by itself
    const sealed = await this.items.get(ID).catch(() => undefined);
    if (sealed === undefined || this.waiting.length || this.closed) return;
    if (!(await this.takeOver(sealed))) await this.giveUp();
  }

  /** What is there now can't be opened with this key. Saving over it would lose it, so nothing more is saved. */
  private async giveUp() {
    if (!(await this.isCurrent().catch(() => true))) return this.close();
    this.closed = true;
    this.problem = "Your memory was changed on another device, and can’t be opened here any more. Reload the page to try again.";
    this.show(this.graph);
  }

  /** Nothing more is saved after this. */
  close() {
    this.closed = true;
    this.wake?.();
    this.listeners.clear();
  }
}
