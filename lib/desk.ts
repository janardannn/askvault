/**
 * What was loaded from the person's database, held in memory, and every change
 * to it, saved behind what is on the screen. Nothing here is kept in the browser.
 */

import { type Item, type ItemKind, type ItemList, type ItemSave, type ItemVersion, type Problem } from "./api";
import { ServerProblem, type Remote } from "./remote";

/**
 * Makes the new state out of the one there is now. Null leaves it as it is. It
 * runs again when another browser was faster, so it mustn't do anything else.
 */
export type Next<T> = (now: T | undefined, gone: { at: number } | undefined) => T | null;

/** Whether a change was made in this tab, or came from the server. */
export type From = "here" | "elsewhere";
type Heard = (kind: ItemKind, id: string, from: From) => void;

/** The server has it but can't open it. It is left as it is, because saving over it would lose it for good. */
export class Damaged extends ServerProblem {
  constructor() {
    super("refused", "This is damaged and can't be read. askvault leaves it as it is.");
    this.name = "Damaged";
  }
}

const WAITS = [1_000, 2_000, 5_000, 10_000, 30_000];
const waitFor = (fails: number) => WAITS[Math.min(fails, WAITS.length) - 1];
/** Saves on their way at once, for all items together. */
const AT_ONCE = 4;
/** Items asked for at once. */
const BATCH = 100;
const LAST_CHANCE = 5_000;
/** After this many tries, an item the server fails on counts as a no. */
const TRIES = 4;

type Code = ServerProblem["code"];
const among = (...codes: Code[]) => (code: Code) => codes.includes(code);
/** The person has to do something first, and then calls `retry`. */
const needsPerson = among("signed-out", "someone-else", "other-lock", "no-database", "no-key");
/** This item can't be saved the way it is now. */
const isNo = among("refused", "too-large");
/** It may have been saved all the same, so exactly the same save is sent again. */
const isUnsure = among("offline", "database", "failed");

const INCOMPLETE = "Your chats didn't load completely.";
const CLOSED = "askvault was closed, so this can't be saved.";

interface Change {
  /** Null deletes it. */
  next: Next<unknown> | null;
  sure: boolean;
  /** These count only the first time. */
  answer: (changed: boolean) => void;
  refuse: (err: unknown) => void;
}

interface Entry {
  kind: ItemKind;
  id: string;
  /** "unknown" until its contents were read. */
  state: "unknown" | "here" | "damaged";
  /** As the server has it. 0 when there is none. */
  version: number;
  at: number;
  gone: boolean;
  data: unknown;
  /** The same with the changes that aren't saved yet. Null when there is none, undefined when that isn't known. */
  value: unknown;
  deletedAt: number | null;
  changes: Change[];
  /** On its way, or to be sent again just like this. */
  sending: { save: ItemSave; changes: Change[] } | null;
  busy: boolean;
  loading: Promise<void> | null;
  /** Why it can't be saved until it changes, or until `retry`. */
  refused: ServerProblem | null;
  fails: number;
  held: boolean;
}

/** Kinds that are asked for together. */
interface Group {
  kinds: ItemKind[];
  /** Every item is known by name, so what isn't listed doesn't exist. */
  listed: boolean;
  done: boolean;
  loading: Promise<void> | null;
  problem: ServerProblem | null;
}
const group = (...kinds: ItemKind[]): Group => ({ kinds, listed: false, done: false, loading: null, problem: null });

const problemOf = (err: unknown): ServerProblem =>
  err instanceof ServerProblem ? err : new ServerProblem("failed", (err as Error)?.message || "Something went wrong while saving.");

/** A copy, so that nothing a caller does later can change what is saved. */
const copyOf = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** Settings can be anything, everything else is an object. */
const isReadable = ({ kind, data }: Item) => data !== null && data !== undefined && (kind === "setting" || typeof data === "object");

/** Saved again without a change, as when it gets locked. Nobody has to hear about that. */
const isSame = (entry: Entry, item: Item) => entry.state === "here" && !entry.gone && !item.gone && entry.data !== null && JSON.stringify(entry.data) === JSON.stringify(item.data);

export interface DeskOptions {
  wait?: (ms: number) => Promise<void>;
  /** Tells other tabs that there is something new. It carries nothing else. Null for none. */
  channel?: BroadcastChannel | null;
}

export class Desk {
  private entries = new Map<string, Entry>();
  private settings = group("setting", "vault");
  private chats = group("chat", "report");
  private groups = [this.settings, this.chats, group("progress"), group("picture")];
  private listeners = new Set<Heard>();
  private savers = new Set<() => void>();
  private wait: (ms: number) => Promise<void>;
  private ahead = 0; // the server's clock, compared with this one
  private going = 0;
  private fails = 0;
  private held = false;
  /** Nothing is sent until `retry`. */
  private stopped: ServerProblem | null = null;
  /** What went wrong last, until something goes well. */
  private trouble: ServerProblem | null = null;
  private wake: () => void = () => {};
  private woken!: Promise<void>;
  private started = false;
  private closed = false;
  private refreshing: Promise<void> | null = null;
  private last: ReturnType<Desk["unsaved"]> = { count: 0, problem: null, code: null };

  constructor(
    private remote: Remote,
    private opts: DeskOptions = {},
  ) {
    this.wait = opts.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.sleepAgain();
  }

  // ---- loading ----------------------------------------------------------------

  /** Settings and vaults are here when it resolves. Chats and reports keep coming. Rejects when they can't be loaded, and can be called again. */
  async open(): Promise<void> {
    await this.fetch(this.settings);
    if (this.started || this.closed) return;
    this.started = true;
    const { channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("askvault") } = this.opts;
    this.opts.channel = channel;
    channel?.addEventListener("message", () => void this.refresh().catch(() => {}));
    void this.keepLoading(this.chats);
  }

  /** Resolves when all of a kind is here. Rejects when the last try to load it failed. */
  async loaded(kind: ItemKind): Promise<void> {
    const wanted = this.groupOf(kind);
    if (wanted.done) return;
    if (wanted.problem && !wanted.loading) throw wanted.problem;
    await this.fetch(wanted);
  }

  /** Null when there is none. Rejects when it can't be loaded or is damaged, which is something else. */
  async get<T>(kind: ItemKind, id: string): Promise<T | null> {
    const entry = this.entry(kind, id);
    if (entry.value === undefined && entry.state === "unknown") await this.load(entry);
    if (entry.state === "damaged" && !entry.changes.length) throw new Damaged();
    return (entry.value ?? null) as T | null;
  }

  /** What is in memory now, for what can't wait. Null when that isn't known, or when it is damaged. */
  peek<T>(kind: ItemKind, id: string): { value: T | null } | null {
    const entry = this.entry(kind, id);
    return entry.value === undefined ? null : { value: entry.value as T | null };
  }

  /** All of a kind but the damaged ones. Waits until all of them are here. */
  async list<T>(kind: ItemKind): Promise<T[]> {
    await this.loaded(kind);
    return [...this.entries.values()].filter((e) => e.kind === kind && e.value !== null && e.value !== undefined).map((e) => e.value as T);
  }

  /** What the server has but can't open. */
  damaged(): { kind: ItemKind; id: string }[] {
    return [...this.entries.values()].filter((e) => e.state === "damaged").map(({ kind, id }) => ({ kind, id }));
  }

  /** When it was last saved, by the server's clock. Null when it isn't there. */
  savedAt(kind: ItemKind, id: string): number | null {
    const entry = this.entry(kind, id);
    return entry.version && !entry.gone ? entry.at : null;
  }

  /** The time by the server's clock. */
  now(): number {
    return Date.now() + this.ahead;
  }

  /** Asks what is new, and reads that. */
  refresh(): Promise<void> {
    return (this.refreshing ??= this.look().finally(() => (this.refreshing = null)));
  }

  private async look(): Promise<void> {
    await Promise.all([this.loaded("setting"), this.loaded("chat")]);
    const { versions, now } = await this.asked(() => this.remote.versions(this.groups.flatMap((g) => g.kinds)));
    this.setClock(now);
    const news: Entry[] = [];
    for (const v of versions) {
      // progress and pictures are only followed once they were read
      if (!this.groupOf(v.kind).listed && !this.entries.has(nameOf(v))) continue;
      const entry = this.entry(v.kind, v.id);
      const isNew = entry.state !== "unknown" && v.version > entry.version;
      // what isn't saved here yet hears about it from its own save
      if (!isNew || entry.changes.length) continue;
      if (v.gone) this.take({ ...v, data: null });
      else news.push(entry);
    }
    await this.read(news);
  }

  private async read(entries: Entry[]): Promise<void> {
    for (let i = 0; i < entries.length; i += BATCH) {
      const batch = entries.slice(i, i + BATCH).map(({ kind, id }) => ({ kind, id }));
      for (const item of await this.asked(() => this.remote.read(batch))) this.take(item);
    }
  }

  /** One request. When it goes well there is no trouble any more. */
  private async asked<T>(work: () => Promise<T>): Promise<T> {
    try {
      const answer = await work();
      this.trouble = null;
      this.fails = 0;
      return answer;
    } catch (err) {
      const problem = problemOf(err);
      if (needsPerson(problem.code)) this.stop(problem);
      throw problem;
    } finally {
      this.tell();
    }
  }

  private groupOf(kind: ItemKind): Group {
    return this.groups.find((g) => g.kinds.includes(kind))!;
  }

  private entry(kind: ItemKind, id: string): Entry {
    const name = nameOf({ kind, id });
    let entry = this.entries.get(name);
    if (!entry) {
      entry = {
        kind, id, state: "unknown", version: 0, at: 0, gone: false, data: null, value: undefined, deletedAt: null,
        changes: [], sending: null, busy: false, loading: null, refused: null, fails: 0, held: false,
      };
      this.entries.set(name, entry);
    }
    if (entry.state === "unknown" && !entry.version && this.groupOf(kind).listed) this.adopt(entry, null);
    return entry;
  }

  /** One try. Everyone who asks meanwhile waits for the same one. */
  private fetch(wanted: Group): Promise<void> {
    return (wanted.loading ??= this.fetchNow(wanted)
      .then(
        () => {
          wanted.done = true;
          wanted.problem = null;
        },
        (err) => {
          wanted.problem = problemOf(err);
          throw wanted.problem;
        },
      )
      .finally(() => {
        wanted.loading = null;
        this.tell();
      }));
  }

  private async fetchNow(wanted: Group): Promise<void> {
    if (this.closed) throw new Error(CLOSED);
    if (!wanted.listed) await this.asked(() => this.remote.items(wanted.kinds, (list) => this.takeList(wanted, list), (item) => this.take(item)));
    const missing = () => [...this.entries.values()].filter((e) => wanted.kinds.includes(e.kind) && e.version > 0 && e.state === "unknown");
    if (missing().length) await this.read(missing());
    if (missing().length) throw new ServerProblem("offline", INCOMPLETE);
  }

  private async keepLoading(wanted: Group): Promise<void> {
    for (let fails = 1; !this.closed && !wanted.done; fails++)
      try {
        await this.fetch(wanted);
      } catch {
        await (this.stopped ? this.woken : this.sleep(waitFor(fails)));
      }
  }

  /** Reads this one alone, for what isn't listed or hasn't come yet. */
  private load(entry: Entry): Promise<void> {
    return (entry.loading ??= (async () => {
      if (this.closed) throw new Error(CLOSED);
      const { kind, id } = entry;
      for (const item of await this.asked(() => this.remote.read([{ kind, id }]))) this.take(item);
      if (entry.state !== "unknown") return;
      // an answer that was cut short looks just like "there is none", so make sure
      const isListed = async () => (await this.asked(() => this.remote.versions([kind]))).versions.some((v) => v.id === id && !v.gone);
      if (entry.version || (await isListed())) throw new ServerProblem("offline", INCOMPLETE);
      if (entry.state === "unknown") this.adopt(entry, null);
    })().finally(() => (entry.loading = null)));
  }

  private setClock(now: number) {
    this.ahead = now - Date.now();
  }

  private takeList(wanted: Group, { versions, now }: ItemList) {
    this.setClock(now);
    for (const v of versions) {
      if (v.gone) {
        this.take({ ...v, data: null });
        continue;
      }
      const entry = this.entry(v.kind, v.id);
      if (entry.state === "unknown") Object.assign(entry, { version: v.version, at: v.at });
    }
    wanted.listed = true;
  }

  /** Something the server sent, unless what is here is as new. */
  private take(item: Item) {
    const entry = this.entry(item.kind, item.id);
    if ((entry.state !== "unknown" && item.version <= entry.version) || entry.sending) return;
    if (!entry.changes.length && isSame(entry, item)) return void Object.assign(entry, { version: item.version, at: item.at });
    this.adopt(entry, item);
    this.emit(entry, "elsewhere");
  }

  /** From here on this is what the server has. What isn't saved yet is made again on top of it. */
  private adopt(entry: Entry, item: Item | null) {
    const gone = !!item?.gone;
    const state = !item || gone || isReadable(item) ? "here" : "damaged";
    Object.assign(entry, { state, version: item?.version ?? 0, at: item?.at ?? 0, gone, data: item && !gone && state === "here" ? item.data : null });
    if (state === "damaged") {
      // what was shown already stays, but can't be saved
      entry.changes = entry.changes.filter((c) => {
        if (c.next && entry.value === undefined) c.refuse(new Damaged());
        return !c.next || entry.value !== undefined;
      });
      entry.refused = entry.changes.some((c) => c.next) ? new Damaged() : null;
      if (entry.refused) this.failSure(entry, entry.refused);
      if (!entry.changes.length) entry.value = undefined;
      return;
    }
    if (entry.refused instanceof Damaged) entry.refused = null;
    entry.value = entry.data;
    entry.deletedAt = gone ? entry.at : null;
    entry.changes = entry.changes.filter((c) => this.make(entry, c));
  }

  // ---- changing ---------------------------------------------------------------

  /**
   * Takes effect in memory at once, and is saved behind that. Resolves with
   * whether something changed: once it is in memory, or with `sure` once it is
   * saved. With `sure` it rejects when the server says no. The change stays
   * here also then, and is saved when that is possible.
   */
  change<T>(kind: ItemKind, id: string, next: Next<T>, { sure = false }: { sure?: boolean } = {}): Promise<boolean> {
    return this.queue(kind, id, next as Next<unknown>, sure);
  }

  /** Leaves a mark, so no other tab brings it back by accident. */
  async remove(kind: ItemKind, id: string): Promise<void> {
    await this.queue(kind, id, null, false);
  }

  private queue(kind: ItemKind, id: string, next: Next<unknown> | null, sure: boolean): Promise<boolean> {
    if (this.closed) return Promise.reject(new Error(CLOSED));
    const entry = this.entry(kind, id);
    if (entry.state === "damaged" && next) return Promise.reject(new Damaged());
    return new Promise((answer, refuse) => {
      const change: Change = { next, sure, answer, refuse };
      const before = entry.value;
      const isMade = this.make(entry, change);
      // one that makes nothing out of nothing has to wait until what is there is known
      if (!isMade && entry.state !== "unknown") return;
      if (isMade || entry.state === "unknown") entry.changes.push(change);
      entry.refused = null;
      if (sure && this.stopped) refuse(this.stopped);
      if (entry.value !== before) this.emit(entry, "here");
      this.tell();
      this.pump();
    });
  }

  /** Works one change into the value. False when nothing comes of it. */
  private make(entry: Entry, change: Change): boolean {
    const { value, deletedAt } = entry;
    const isUnknown = entry.state === "unknown" && value === undefined;
    if (!change.next) {
      if (value === null && entry.state !== "unknown") return change.answer(false), false;
      Object.assign(entry, { value: null, deletedAt: this.now() });
    } else {
      let made: unknown;
      try {
        made = change.next(value ?? undefined, deletedAt === null ? undefined : { at: deletedAt });
        if (made !== null) made = copyOf(made);
      } catch (err) {
        if (!isUnknown) change.refuse(err);
        return false;
      }
      if (made === null) {
        if (!isUnknown) change.answer(false);
        return false;
      }
      Object.assign(entry, { value: made, deletedAt: null });
    }
    if (!change.sure) change.answer(true);
    return true;
  }

  // ---- saving -----------------------------------------------------------------

  private pump() {
    for (const entry of this.entries.values()) {
      if (this.going >= AT_ONCE || this.held || this.stopped || this.closed) return;
      if (!entry.changes.length || entry.busy || entry.held || entry.refused) continue;
      this.going++;
      entry.busy = true;
      void this.save(entry)
        .catch((err) => this.failed(entry, problemOf(err)))
        .finally(() => {
          this.going--;
          entry.busy = false;
          this.tell();
          this.pump();
        });
    }
  }

  private async save(entry: Entry): Promise<void> {
    // something that is probably new is saved as new, and if there is one already the server says so
    const isNew = entry.state === "unknown" && !entry.version && entry.value !== null && entry.value !== undefined;
    if (entry.state === "unknown" && !isNew) {
      await this.load(entry);
      this.emit(entry, "elsewhere");
    }
    if (!entry.changes.length || entry.refused) return;
    const { kind, id, version: base } = entry;
    const sending = (entry.sending ??= { save: { kind, id, base, data: entry.value ?? null, token: crypto.randomUUID() }, changes: [...entry.changes] });
    const answer = await this.remote.save(sending.save);
    entry.sending = null;
    this.fails = 0;
    this.trouble = null;
    if ("clash" in answer) {
      const { now } = answer.clash;
      // it would go round in circles
      if ((now?.version ?? 0) === sending.save.base) throw new ServerProblem("failed", "The askvault server gave an answer that makes no sense.");
      this.adopt(entry, now);
      this.emit(entry, "elsewhere");
      return;
    }
    entry.fails = 0;
    const { version, at } = answer.saved;
    const { data } = sending.save;
    Object.assign(entry, { state: "here", version, at, data, gone: data === null });
    const saved = new Set(sending.changes);
    entry.changes = entry.changes.filter((c) => !saved.has(c));
    for (const change of saved) change.answer(true);
    this.opts.channel?.postMessage("new");
  }

  private failed(entry: Entry, problem: ServerProblem) {
    const { code } = problem;
    // it wasn't saved, so the next try can take along what came since
    if (!isUnsure(code)) entry.sending = null;
    if (needsPerson(code)) return this.stop(problem);
    if (isNo(code)) {
      entry.refused = problem;
      return this.failSure(entry, problem);
    }
    this.trouble = problem;
    if (code === "failed") {
      if (++entry.fails >= TRIES) this.failSure(entry, problem);
      entry.held = true;
      void this.sleep(waitFor(entry.fails)).then(() => (entry.held = false)).then(() => this.pump());
    } else if (!this.held) {
      this.held = true;
      void this.sleep(waitFor(++this.fails)).then(() => (this.held = false)).then(() => this.pump());
    }
  }

  /** Those who wanted to be sure hear that it isn't saved. The changes stay. */
  private failSure(entry: Entry, problem: unknown) {
    for (const change of entry.changes) if (change.sure) change.refuse(problem);
  }

  private stop(problem: ServerProblem) {
    this.stopped = problem;
    for (const entry of this.entries.values()) this.failSure(entry, problem);
  }

  /** Until the time is over, or somebody calls `retry`. */
  private sleep(ms: number): Promise<void> {
    return Promise.race([this.wait(ms), this.woken]);
  }
  private sleepAgain() {
    this.woken = new Promise((done) => (this.wake = done));
  }

  /** Tries everything again now, for "Try again" and after signing in. */
  retry(): void {
    this.stopped = null;
    this.trouble = null;
    this.fails = 0;
    for (const entry of this.entries.values()) if (!(entry.refused instanceof Damaged)) entry.refused = null;
    const wake = this.wake;
    this.sleepAgain();
    wake();
    this.tell();
    this.pump();
  }

  /** Tries to save what is left, for at most 5 seconds. */
  async finish(): Promise<void> {
    if (this.closed) return;
    this.retry();
    const isOver = () => !this.last.count || !!this.stopped || [...this.entries.values()].every((e) => !e.changes.length || e.refused);
    if (!isOver()) {
      let forget = () => {};
      const over = new Promise<void>((done) => (forget = this.onUnsaved(() => isOver() && done())));
      await Promise.race([over, this.wait(LAST_CHANCE)]);
      forget();
    }
  }

  /** Saves what it can, and then nothing any more. */
  async close(): Promise<void> {
    if (this.closed) return;
    await this.finish();
    this.closed = true;
    this.opts.channel?.close();
    for (const entry of this.entries.values()) this.failSure(entry, new Error(CLOSED));
    this.wake();
    this.savers.clear();
    this.listeners.clear();
  }

  // ---- telling ----------------------------------------------------------------

  /** Hears of every change in memory. */
  onChange(cb: Heard): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }
  private emit({ kind, id }: Entry, from: From) {
    for (const cb of [...this.listeners]) cb(kind, id, from);
  }

  /** How many things aren't saved yet, and what is in the way. There can be a problem also when all is saved: then something couldn't be loaded. The same object until something changes. */
  unsaved(): { count: number; problem: string | null; code: Problem["code"] | null } {
    return this.last;
  }
  onUnsaved(cb: () => void): () => void {
    this.savers.add(cb);
    return () => void this.savers.delete(cb);
  }
  private tell() {
    const waiting = [...this.entries.values()].filter((e) => e.changes.length);
    const problem = this.stopped ?? waiting.find((e) => e.refused)?.refused ?? this.trouble ?? this.groups.find((g) => g.problem)?.problem ?? null;
    const now = { count: waiting.length, problem: problem?.message ?? null, code: problem && problem.code !== "offline" ? problem.code : null };
    if (now.count === this.last.count && now.problem === this.last.problem && now.code === this.last.code) return;
    this.last = now;
    for (const cb of [...this.savers]) cb();
  }
}

const nameOf = ({ kind, id }: Pick<ItemVersion, "kind" | "id">) => `${kind}/${id}`;

// ---- the one in use -------------------------------------------------------------

let inUse: Desk | null = null;
const followers = new Set<() => void>();

/** Makes this the one that everything in `lib/` reads from and saves to. Null when nobody is signed in. */
export function setDesk(next: Desk | null): void {
  inUse = next;
  for (const cb of [...followers]) cb();
}

export function desk(): Desk {
  if (!inUse) throw new Error("Your chats and settings aren't loaded yet.");
  return inUse;
}

/** For what is also asked before anyone has signed in. */
export const deskIfOpen = (): Desk | null => inUse;

/** Hears when another desk is in use, or none any more. */
export function onDesk(cb: () => void): () => void {
  followers.add(cb);
  return () => void followers.delete(cb);
}
