/**
 * Locks chats, reports, readings and pictures with the passphrase before they
 * leave the browser, and opens them when they come back. Whoever saves and
 * loads through this only sees them open, and the server only sees them locked.
 * What was saved before chats were locked gets locked as soon as it comes by.
 */

import { CHAT_KINDS, isChatKind, type Item, type ItemKind } from "./api";
import { seal, unseal } from "./lock";
import { LockedItems } from "./locked-items";
import { ServerProblem, type Remote } from "./remote";

/** What an open safe has to lock with. */
export interface Opened {
  key: CryptoKey;
  /** The id of the lock, see LockedKey. */
  lock: string;
}

const nameOf = ({ kind, id }: { kind: ItemKind; id: string }) => `${kind}/${id}`;
/** Not locked yet. One that the server can't open has no data. */
const isPlain = ({ kind, data }: Item) => isChatKind(kind) && typeof data === "object" && data !== null;

/** Few enough that what the person does meanwhile isn't held up. */
const AT_ONCE = 3;
/** In the item `lock/all`: the lock with which everything from before was locked. */
const ALL = "all";
const nothing = () => {};

export class LockedRemote implements Remote {
  private opened: Opened | null = null;
  private give: (opened: Opened) => void = nothing;
  private given = new Promise<Opened>((done) => (this.give = done));
  private waiting: { item: Item; tell: (item: Item) => void }[] = [];
  private known = new Set<string>();
  private going = 0;
  private idle: (() => void)[] = [];
  /** How many couldn't be locked. */
  private failed = 0;
  private all: Promise<boolean> | null = null;
  /** Hears that the person started over in another place, so nothing can be saved with this key any more. */
  onOtherLock: () => void = nothing;

  constructor(private remote: Remote) {}

  /**
   * From now on this is what counts. Nothing of a chat is given out before that. It stays
   * when the screen is locked, so that an answer that is being written can still be saved.
   * True when it is another lock than before.
   */
  use = (opened: Opened): boolean => {
    const isOther = !!this.opened && this.opened.lock !== opened.lock;
    this.opened = opened;
    this.give(opened);
    return isOther;
  };
  private key = async () => this.opened ?? this.given;

  me = () => this.remote.me();
  versions = (kinds: ItemKind[]) => this.remote.versions(kinds);

  /** Asks at once, also while the passphrase is still being typed, so that everything is here sooner. */
  async items(kinds: ItemKind[], onList: Parameters<Remote["items"]>[1], onItem: (item: Item) => void): Promise<void> {
    const opening: Promise<void>[] = [];
    await this.remote.items(kinds, onList, (item) => {
      if (isChatKind(item.kind)) opening.push(this.open(item, onItem).then(onItem));
      else onItem(item);
    });
    await Promise.all(opening);
  }

  read = async (items: Parameters<Remote["read"]>[0]): Promise<Item[]> => Promise.all((await this.remote.read(items)).map((item) => this.open(item)));

  save: Remote["save"] = async (save) => {
    if (!isChatKind(save.kind)) return this.remote.save(save);
    const { key, lock } = await this.key();
    const answer = await this.remote.save(save.data === null ? save : { ...save, data: await seal(key, nameOf(save), save.data), lock }).catch((err) => {
      if (err instanceof ServerProblem && err.code === "other-lock") this.onOtherLock();
      throw err;
    });
    if ("saved" in answer || !answer.clash.now) return answer;
    return { clash: { now: await this.open(answer.clash.now) } };
  };

  /** Without data when it can't be opened, which is how the server says that something is damaged. `tell` hears of it again once it was locked. */
  private async open(item: Item, tell: (item: Item) => void = nothing): Promise<Item> {
    if (!isChatKind(item.kind) || item.gone) return item;
    const { key } = await this.key();
    if (typeof item.data === "string") return { ...item, data: await unseal(key, nameOf(item), item.data).catch(() => null) };
    if (isPlain(item)) this.lockLater(item, tell);
    return item;
  }

  // ---- what was saved before chats were locked --------------------------------------

  private lockLater(item: Item, tell: (item: Item) => void = nothing) {
    const name = `${nameOf(item)} ${item.version}`;
    if (this.known.has(name)) return; // it came by twice
    this.known.add(name);
    this.waiting.push({ item, tell });
    this.work();
  }

  private work() {
    while (this.going < AT_ONCE && this.waiting.length) {
      const { item, tell } = this.waiting.shift()!;
      this.going++;
      void this.lockNow(item)
        .then(
          (saved) => saved && tell(saved),
          () => {
            this.failed++;
            this.known.delete(`${nameOf(item)} ${item.version}`); // the next time it comes by
          },
        )
        .finally(() => {
          this.going--;
          this.work();
          if (!this.going) for (const done of this.idle.splice(0)) done();
        });
    }
  }

  /** The same again, but locked. Null when somebody changed it meanwhile. What they saved is locked, or comes by here as well. */
  private async lockNow({ kind, id, version, data, ...rest }: Item): Promise<Item | null> {
    const answer = await this.save({ kind, id, base: version, data, token: crypto.randomUUID() });
    return "saved" in answer ? { ...rest, kind, id, data, version: answer.saved.version, at: answer.saved.at } : null;
  }

  /**
   * Goes through everything that is saved, once for each lock, so that nothing from before
   * stays readable only because nobody opened it again. Once more when something came by
   * that wasn't locked, since a tab from before may still be saving. Resolves with whether this
   * was the first time and there were chats. Rejects when some are left, and can be called again.
   */
  lockAll(): Promise<boolean> {
    return (this.all ??= this.lockEverything().finally(() => (this.all = null)));
  }
  private async lockEverything(): Promise<boolean> {
    const { lock } = await this.key();
    const marks = new LockedItems(this.remote, "lock");
    const isFirst = (await marks.get(ALL)) !== lock;
    if (!isFirst && !this.known.size && !this.failed) return false;
    let found = 0;
    this.failed = 0;
    await this.remote.items([...CHAT_KINDS], nothing, (item) => {
      if (!item.gone) found++;
      if (isPlain(item)) this.lockLater(item);
    });
    if (this.going) await new Promise<void>((done) => this.idle.push(done));
    if (this.failed) throw new Error("Some chats aren’t locked yet.");
    if (isFirst) await marks.save(ALL, lock);
    return isFirst && found > 0;
  }
}

/** Of a lock that is gone, nobody needs to know what was locked with it. */
export async function forgetLocked(remote: Remote): Promise<void> {
  const marks = new LockedItems(remote, "lock");
  if ((await marks.get(ALL)) !== null) await marks.remove(ALL);
}

/** For a passphrase that was forgotten: deletes all of it, also what isn't locked yet, or there would be a way around the passphrase. */
export async function dropChats(remote: Remote): Promise<void> {
  const { versions } = await remote.versions([...CHAT_KINDS]);
  const next = versions.filter((v) => !v.gone).values();
  const worker = async () => {
    for (const { kind, id, version } of next) {
      for (let base = version; base > 0; ) {
        const answer = await remote.save({ kind, id, base, data: null, token: crypto.randomUUID() });
        // somebody saved it a moment ago
        base = "saved" in answer || !answer.clash.now || answer.clash.now.gone ? 0 : answer.clash.now.version;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}
