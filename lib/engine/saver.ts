/** Saves new embeddings in packs, a few hundred at a time, and holds on to them until that worked. */

import type { Vectors } from "./pack";

/** As many as this are worth a pack of their own. */
const PACK = 500;
const MOST = 1000;
/** The longest that something paid for exists only in this tab. */
const PATIENCE = 10_000;
const PAUSES = [1000, 2000, 5000, 10_000, 30_000, 60_000];

export class Saver {
  /** Why the last try failed. */
  problem: unknown = null;
  private waiting: Vectors = [];
  /** When the first of those that wait came. */
  private since = 0;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<boolean> | null = null;
  /** Someone wants everything saved now, not only what fills a pack. */
  private hurry = false;
  private closed = false;

  constructor(
    private save: (vectors: Vectors) => Promise<void>,
    /** Called when saving works again after it didn't. */
    private onRecovered: () => void = () => {},
  ) {}

  /** So much that was paid for waits here that no more should be made. */
  get isStuck(): boolean {
    return this.problem !== null && this.waiting.length >= MOST;
  }

  add(vectors: Vectors): void {
    if (!vectors.length) return;
    if (!this.waiting.length) this.since = Date.now();
    this.waiting.push(...vectors);
    if (this.waiting.length >= PACK && this.problem === null) void this.start();
    else this.later();
  }

  /** One try to save everything now. False when it failed, and then it is tried again later. */
  async flush(): Promise<boolean> {
    this.hurry = true;
    if (this.saving && !(await this.saving)) return false;
    this.hurry = this.waiting.length > 0;
    return this.hurry ? this.start() : true;
  }

  /** Saves what is left, for at most this long. */
  async close(within: number): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    const end = Date.now() + within;
    const pause = (ms: number) => new Promise<boolean>((r) => setTimeout(() => r(false), Math.max(0, ms)));
    while (this.waiting.length && Date.now() < end) {
      if (await Promise.race([this.flush(), pause(end - Date.now())])) return;
      await pause(Math.min(500, end - Date.now()));
    }
  }

  /** Nobody needs what is left. */
  stop(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.waiting = [];
  }

  private start(): Promise<boolean> {
    return (this.saving ??= this.run().finally(() => {
      this.saving = null;
      this.hurry = false;
      if (this.waiting.length) this.later();
    }));
  }

  private async run(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.waiting.length) {
      const pack = this.waiting.slice(0, MOST);
      const started = Date.now();
      try {
        await this.save(pack);
      } catch (err) {
        this.problem = err;
        this.failures++;
        return false;
      }
      this.waiting.splice(0, pack.length);
      this.since = started;
      this.failures = 0;
      if (this.problem !== null) {
        this.problem = null;
        this.onRecovered();
      }
      if (!this.hurry && this.waiting.length < PACK) break;
    }
    return true;
  }

  private later() {
    if (this.timer !== undefined || this.saving || this.closed) return;
    const pause = this.failures ? PAUSES[Math.min(this.failures, PAUSES.length) - 1] : Math.max(0, this.since + PATIENCE - Date.now());
    this.timer = setTimeout(() => void this.start(), pause);
  }
}
