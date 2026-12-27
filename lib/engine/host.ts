/**
 * Decides which tab runs the engine. Chrome lets one tab at a time open the
 * index, so a named lock marks the owner. The others report "blocked" until
 * the owner closes or they take over.
 */

import { EngineCore } from "./core";
import { BLOCKED, EngineError } from "./errors";
import type { Engine, EngineConfig, IndexStatus } from "./protocol";
import { isDamaged, type Db } from "./schema";

/** Where the index lives. Only the tab holding the lock may open it. */
export interface Store {
  open(): Promise<Db>;
  close(): void;
  /** Throw the file away. Called when it is damaged; `open` then makes a new one. */
  erase(): Promise<void>;
}

export interface HostOptions {
  root: FileSystemDirectoryHandle;
  vaultId: string;
  locks: LockManager;
  store: Store;
  onStatus: (s: IndexStatus) => void;
  /** How long a page that is just closing gets to let go. */
  grace?: number;
}

type Hosted = Omit<Engine, "onStatus" | "close">;

export class EngineHost implements Hosted {
  private core: EngineCore | null = null;
  private config: EngineConfig = { excluded: [], embedding: null };
  private letGo: (() => void) | null = null;
  private claiming: Promise<unknown> = Promise.resolve();
  private problem: string | null = null; // why the index couldn't be opened
  private closed = false;

  constructor(private opts: HostOptions) {}

  async start(): Promise<void> {
    await this.claim({ signal: AbortSignal.timeout(this.opts.grace ?? 1000) });
    this.report();
  }

  // ---- owning the index -----------------------------------------------------

  /** Get the lock and open the index. Does nothing if this tab already has it. */
  private claim(how: LockOptions): Promise<void> {
    const attempt = this.claiming.then(async () => {
      if (this.core || this.closed) return;
      try {
        if (await this.lock(how)) await this.open();
        this.problem = null;
      } catch (err) {
        this.problem = `askvault couldn't open its search index in this browser (${(err as Error)?.message || err}). Close other askvault tabs, then reload.`;
        this.giveUp();
      }
    });
    this.claiming = attempt;
    return attempt;
  }

  private lock(how: LockOptions): Promise<boolean> {
    return new Promise((resolve, reject) => {
      let mine: (() => void) | null = null;
      this.opts.locks
        .request(`askvault-engine-${this.opts.vaultId}`, how, (lock) => {
          resolve(lock !== null);
          if (!lock) return;
          return new Promise<void>((done) => (this.letGo = mine = done)); // held until then
        })
        .catch((err: Error) => {
          if (!mine) return err.name === "AbortError" || err.name === "TimeoutError" ? resolve(false) : reject(err);
          // another tab took it
          if (this.letGo === mine) {
            this.giveUp();
            this.report();
          }
        });
    });
  }

  private async open(): Promise<void> {
    const { store, root, onStatus } = this.opts;
    const make = async () => new EngineCore({ db: await store.open(), root, onStatus: (s) => this.core && onStatus(s) });
    let core: EngineCore;
    try {
      core = await make();
    } catch (err) {
      if (!isDamaged(err)) throw err;
      await this.replace();
      core = await make();
    }
    if (!this.letGo) {
      // another tab took it while it was opening
      core.close();
      return store.close();
    }
    await core.configure(this.config);
    this.core = core;
  }

  private async replace() {
    this.opts.store.close();
    await this.opts.store.erase();
  }

  /** Stop, and let go of the files before the lock. */
  private giveUp() {
    this.core?.close();
    this.core = null;
    this.opts.store.close();
    this.letGo?.();
    this.letGo = null;
  }

  close(): void {
    this.closed = true;
    this.giveUp();
  }

  // ---- the engine, as long as this tab has it -------------------------------

  private async ask<T>(work: (core: EngineCore) => Promise<T>): Promise<T> {
    const core = this.core;
    if (!core) throw new EngineError(this.problem ?? BLOCKED);
    try {
      return await work(core);
    } catch (err) {
      throw this.core === core ? err : new EngineError(BLOCKED);
    }
  }

  async configure(config: EngineConfig) {
    this.config = config;
    if (this.core) await this.ask((core) => core.configure(config));
  }

  async sync(): Promise<IndexStatus> {
    // the other tab may have closed since
    if (!this.core) await this.claim({ ifAvailable: true });
    return this.update((core) => core.sync());
  }

  async rebuild(): Promise<IndexStatus> {
    if (!this.core) await this.claim({ ifAvailable: true });
    const status = await this.update((core) => core.rebuild());
    if (!this.core?.damaged) return status;
    this.core.close();
    this.core = null;
    await this.replace();
    await this.open();
    return this.sync();
  }

  async takeOver(): Promise<IndexStatus> {
    if (!this.core) await this.claim({ steal: true });
    return this.sync();
  }

  private async update(work: (core: EngineCore) => Promise<IndexStatus>): Promise<IndexStatus> {
    try {
      return await this.ask(work);
    } catch (err) {
      if (this.core) throw err;
      return this.status();
    }
  }

  async status(): Promise<IndexStatus> {
    if (this.core) return this.core.status();
    const none = { notes: 0, sections: 0, embedded: 0, failed: [], updatedAt: null };
    return { state: this.problem ? "error" : "blocked", ...none, message: this.problem ?? BLOCKED };
  }

  private report() {
    if (!this.closed) void this.status().then(this.opts.onStatus);
  }

  search: Hosted["search"] = (...args) => this.ask((core) => core.search(...args));
  findExact: Hosted["findExact"] = (...args) => this.ask((core) => core.findExact(...args));
  listNotes: Hosted["listNotes"] = (...args) => this.ask((core) => core.listNotes(...args));
  readNote: Hosted["readNote"] = (...args) => this.ask((core) => core.readNote(...args));
  related: Hosted["related"] = (...args) => this.ask((core) => core.related(...args));
  facets: Hosted["facets"] = () => this.ask((core) => core.facets());
  estimateEmbedding: Hosted["estimateEmbedding"] = () => this.ask((core) => core.estimateEmbedding());
}
