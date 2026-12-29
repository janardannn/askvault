/** Keeps a person's database open while it is in use, so that not every request has to connect again. */

import { createHash } from "node:crypto";
import type { Keeper } from "./accounts";
import { publicIp, readAddress } from "./address";
import { DatabaseTrouble } from "./database-trouble";
import { openStore, type Store } from "./store";
import { Refused, Trouble } from "./trouble";

const IDLE = 60_000;
const MOST_OPEN = 60; // the server may have about a thousand connections, and each store three

interface Entry {
  store: Promise<Store>;
  /** Questions that aren't answered yet. */
  busy: number;
  usedAt: number;
  timer?: NodeJS.Timeout;
}

export type Opener = (keeper: Keeper, database: NonNullable<Keeper["database"]>) => Promise<Store>;

/** The usual way in: the name is looked up and checked every time a connection is opened. */
export const opener =
  (local = false): Opener =>
  async ({ dataKey }, { address: text, certified }) => {
    const address = readAddress(text, { local });
    const ip = address.local ? "127.0.0.1" : address.kind === "sqlite" ? null : await publicIp(address.host);
    return openStore(address, { dataKey, ip, certified });
  };

/** `storeOf(keeper)`: shared by everything the person does at the same time, and closed after a minute without use. */
export function storePool(open: Opener, idle = IDLE): (keeper: Keeper) => Promise<Store> {
  const entries = new Map<string, Entry>();

  function shut(name: string, entry: Entry) {
    if (entries.get(name) === entry) entries.delete(name);
    clearTimeout(entry.timer);
    void entry.store.then((store) => store.close()).catch(() => {});
  }

  function rest(name: string, entry: Entry) {
    clearTimeout(entry.timer);
    entry.usedAt = Date.now();
    entry.timer = setTimeout(() => entry.busy === 0 && shut(name, entry), idle);
    entry.timer.unref();
  }

  /** Makes room by closing the one that was unused the longest. */
  function makeRoom() {
    if (entries.size < MOST_OPEN) return;
    const [longest] = [...entries].filter(([, e]) => e.busy === 0).sort(([, a], [, b]) => a.usedAt - b.usedAt);
    if (longest) shut(...longest);
    else throw new Trouble("too-often", "askvault is very busy right now. Try again in a minute.");
  }

  return async (keeper) => {
    if (!keeper.database) throw new Trouble("no-database", "Connect your database first.");
    // the data key belongs to the name, so that a store can never be handed to somebody else
    const name = createHash("sha256").update(JSON.stringify([keeper.userId, keeper.dataKey.toString("hex"), keeper.database.address, keeper.database.certified])).digest("hex");
    let entry = entries.get(name);
    // a server that was put to sleep doesn't notice that a minute has passed, and its connections are dead
    if (entry && entry.busy === 0 && Date.now() - entry.usedAt > idle) {
      shut(name, entry);
      entry = undefined;
    }
    if (!entry) {
      makeRoom();
      const made: Entry = { store: open(keeper, keeper.database), busy: 0, usedAt: Date.now() };
      entries.set(name, made);
      entry = made;
    }
    const current = entry;
    try {
      const store = await current.store;
      rest(name, current);
      return watched(store, current, () => rest(name, current), () => shut(name, current));
    } catch (err) {
      shut(name, current);
      // a saved address was fine once, so there is nothing to put right in it. The reason stays for one that is new
      throw err instanceof Refused ? Object.assign(new DatabaseTrouble("away"), { cause: err }) : err;
    }
  };
}

/** What is behind the stores that were given out, because a copy goes straight from one to the other. */
const behind = new WeakMap<Store, { store: Store; during: <T>(work: () => Promise<T>) => Promise<T> }>();

/** The same store, that says when it is in use, and when its connections have become useless. */
function watched(store: Store, entry: Entry, done: () => void, broken: () => void): Store {
  const failed = (err: unknown) => {
    if (err instanceof DatabaseTrouble && err.why === "away") broken();
    return err;
  };
  const during = async <T>(work: () => Promise<T>): Promise<T> => {
    entry.busy++;
    try {
      return await work();
    } catch (err) {
      throw failed(err);
    } finally {
      entry.busy--;
      done();
    }
  };
  const given: Store = {
    holds: () => during(() => store.holds()),
    ready: () => during(() => store.ready()),
    setUp: (opts) => during(() => store.setUp(opts)),
    versions: (kinds) => during(() => store.versions(kinds)),
    read: (kind, ids) => during(() => store.read(kind, ids)),
    save: (row) => during(() => store.save(row)),
    add: (kind, id, body) => during(() => store.add(kind, id, body)),
    drop: (kind, ids) => during(() => store.drop(kind, ids)),
    wipe: () => during(() => store.wipe()),
    copyTo(other, onStep) {
      const target = behind.get(other);
      return during(() => (target ? target.during(() => store.copyTo(target.store, onStep)) : store.copyTo(other, onStep)));
    },
    async *each(kinds, ids) {
      entry.busy++;
      try {
        yield* store.each(kinds, ids);
      } catch (err) {
        throw failed(err);
      } finally {
        entry.busy--;
        done();
      }
    },
    close: async () => {}, // others may be using it
  };
  behind.set(given, { store, during });
  return given;
}
