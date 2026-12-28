/**
 * An encrypted copy of chats, reports and preferences in the user's database.
 * Its owner can see how many there are and when each changed, and nothing else.
 */

import { decryptSecret, encryptSecret, type EncryptedBlob } from "../crypto";
import { isSound } from "./records";
import { newKey, openBox, type Box } from "./seal";
import { canonical, keyOf, needsOlder, type Mirror, type SyncRecord } from "./sync";
import {
  DatabaseError,
  execute,
  isMissingTable,
  query,
  TooLarge,
  whyFailed,
  type DatabaseConfig,
  type Outcome,
  type Statement,
} from "./turso";

const TABLE = "askvault_items";
const CREATE = `CREATE TABLE IF NOT EXISTS ${TABLE} (kind TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, deleted INTEGER NOT NULL, mark TEXT, data TEXT, PRIMARY KEY (kind, id))`;
const INSERT = `INSERT INTO ${TABLE} (kind, id, at, deleted, mark, data) VALUES (?, ?, ?, ?, ?, ?)`;
// another device may have saved something newer since this one looked
const SAVE = `${INSERT} ON CONFLICT (kind, id) DO UPDATE SET at = excluded.at, deleted = excluded.deleted, mark = excluded.mark, data = excluded.data WHERE excluded.at > ${TABLE}.at OR (excluded.at = ${TABLE}.at AND excluded.deleted >= ${TABLE}.deleted)`;
const LIST = `SELECT kind, id, at, deleted, mark, length(data) FROM ${TABLE} WHERE kind <> 'key'`;
const LOAD = `SELECT data FROM ${TABLE} WHERE kind = ? AND id = ?`;
const KEY = `SELECT mark, data FROM ${TABLE} WHERE kind = 'key'`;
const RELOCK = `UPDATE ${TABLE} SET data = ?, at = ? WHERE kind = 'key' AND mark = ?`;
const EXISTS = `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = '${TABLE}'`;

const BATCH_SIZE = 1_000_000; // characters in one request, so a slow connection keeps up
const BATCH_COUNT = 50;
const KEY_NAME = "askvault key";
const GONE = "This database no longer holds your askvault data. It may have been deleted from another device. Disconnect it, or connect it again to save a new copy.";

// ---- setting up -------------------------------------------------------------

/** What is there already, without changing anything. */
export async function inspect(cfg: DatabaseConfig): Promise<"empty" | "in use"> {
  const [[[tables]]] = await query(cfg, [{ sql: EXISTS }]);
  if (!tables) return "empty";
  const [[key]] = await query(cfg, [{ sql: KEY }]);
  return key ? "in use" : "empty";
}

/**
 * Joins the database, or sets it up. Resolves with the key its contents are
 * locked with. A key that is already there is never replaced.
 */
export async function join(cfg: DatabaseConfig, passphrase: string, ownKey?: string): Promise<string> {
  const read = async () => (await query(cfg, [{ sql: CREATE }, { sql: KEY }]))[1][0] as [string, string] | undefined;
  let there = await read();
  if (!there) {
    const key = ownKey ?? newKey();
    const mark = await (await openBox(key)).mark(KEY_NAME);
    const locked = JSON.stringify(await encryptSecret(key, passphrase));
    await query(cfg, [{ sql: `${INSERT} ON CONFLICT (kind, id) DO NOTHING`, args: ["key", "main", Date.now(), 0, mark, locked] }]);
    // another device may have been first
    there = await read();
    if (!there) throw new DatabaseError("The database didn't keep what was saved. Try again.");
  }
  const [mark, locked] = there;
  if (ownKey && (await (await openBox(ownKey)).mark(KEY_NAME)) === mark) {
    await relock(cfg, ownKey, await encryptSecret(ownKey, passphrase));
    return ownKey;
  }
  try {
    return await decryptSecret(JSON.parse(locked) as EncryptedBlob, passphrase);
  } catch {
    throw new DatabaseError(
      "This database was set up with a different passphrase. Change the passphrase of this browser to that one in Settings, then connect again. Nothing was changed.",
    );
  }
}

/** Only replaces the lock on this very key. */
export async function relock(cfg: DatabaseConfig, key: string, locked: EncryptedBlob, signal?: AbortSignal): Promise<void> {
  const mark = await (await openBox(key)).mark(KEY_NAME);
  const [done] = await execute(cfg, [{ sql: RELOCK, args: [JSON.stringify(locked), Date.now(), mark] }], signal);
  if ("error" in done) throw failure(done.error);
}

const failure = (error: string) => new DatabaseError(isMissingTable(error) ? GONE : whyFailed(error));

export async function erase(cfg: DatabaseConfig): Promise<void> {
  await query(cfg, [{ sql: `DROP TABLE IF EXISTS ${TABLE}` }]);
}

// ---- syncing ----------------------------------------------------------------

const about = (r: Pick<SyncRecord, "kind" | "id" | "at">) => `${keyOf(r)}/${r.at}`;

export function databaseMirror(cfg: DatabaseConfig, key: string, signal: AbortSignal): Mirror {
  let box: Promise<Box> | null = null;
  // an edit always changes the time, so each version is marked once
  const marks = new Map<string, string>();

  /** Only the user's own devices can make one, for a deletion as well as for contents. */
  async function markOf(record: SyncRecord): Promise<string> {
    const gone = record.data === null;
    const name = gone ? `${about(record)}\ndeleted` : about(record);
    const mark = marks.get(name) ?? (await (await (box ??= openBox(key))).mark(gone ? name : `${name}\n${canonical(record.data)}`));
    marks.set(name, mark);
    return mark;
  }

  /** Always one outcome for each statement. */
  async function send(statements: Statement[]): Promise<Outcome[]> {
    try {
      const done = await execute(cfg, statements, signal);
      return statements.map((_, i) => done[i] ?? { error: "No answer" });
    } catch (err) {
      if (!(err instanceof TooLarge) || statements.length > 1) throw err;
      return [{ error: err.message }];
    }
  }

  /** `mine` holds what this browser has. */
  async function load(rows: Row[], mine: Map<string, SyncRecord>): Promise<{ records: SyncRecord[]; unreadable: string[] }> {
    const records: SyncRecord[] = [];
    const unreadable: string[] = [];
    for (const batch of batches(rows, (r) => r.size)) {
      const found = await send(batch.map((r) => ({ sql: LOAD, args: [r.kind, r.id] })));
      for (const [i, row] of batch.entries()) {
        const { kind, id, at } = row;
        const got = found[i];
        try {
          if ("error" in got) throw new Error(got.error);
          const data = await (await (box ??= openBox(key))).open(String(got.rows[0]?.[0]), about(row));
          if (!isSound({ kind, id, at, data })) throw new Error("Not what it should be");
          records.push({ kind, id, at, data });
          marks.delete(about(row)); // it may replace the version that was marked
        } catch {
          const own = mine.get(keyOf(row));
          // a later version of a chat replaces it, or nothing said there from now on would be copied
          if (kind === "chat" && own && own.at > at) records.push({ kind, id, at, data: "older" });
          else unreadable.push(keyOf(row));
        }
      }
    }
    return { records, unreadable };
  }

  return {
    holds: () => true,

    async read(local) {
      const [keys, list] = await execute(cfg, [{ sql: KEY }, { sql: LIST }], signal);
      for (const o of [keys, list]) if ("error" in o) throw failure(o.error);
      const [found] = (keys as { rows: unknown[][] }).rows;
      if (!found) throw new DatabaseError(GONE);
      if (found[0] !== (await (await (box ??= openBox(key))).mark(KEY_NAME)))
        throw new DatabaseError("This database was set up again with a new key. Disconnect it here, then connect it again.");

      const mine = new Map(local.map((r) => [keyOf(r), r]));
      const records: SyncRecord[] = [];
      const wanted: Row[] = [];
      const forged: string[] = [];
      for (const cells of (list as { rows: unknown[][] }).rows) {
        const [kind, id, at, deleted, mark, size] = cells as [SyncRecord["kind"], string, number, number, string | null, number | null];
        const row = { kind, id, at, size: size ?? 0 };
        const own = mine.get(keyOf(row));
        if (deleted) {
          const gone = { kind, id, at, data: null };
          const outdated = own !== undefined && own.at > at; // so it can't do anything, and is replaced
          if (outdated || (isSound(gone) && (await markOf(gone)) === mark)) records.push(gone);
          else forged.push(keyOf(row));
        } else if (own && ((own.at > at && !needsOlder(own)) || (own.at === at && own.data !== null && (await markOf(own)) === mark)))
          // already here, or older than what is here: either way its contents don't matter.
          // Unless the two are put together
          records.push({ kind, id, at, data: own.at > at ? "older" : own.data });
        else if (own?.at === at && own.data === null) records.push({ kind, id, at, data: "older" });
        else wanted.push(row);
      }
      const loaded = await load(wanted, mine);
      return { records: [...records, ...loaded.records], unreadable: loaded.unreadable, forged };
    },

    async write(records) {
      const failed: string[] = [];
      const statements: { key: string; statement: Statement }[] = [];
      for (const r of records) {
        const { kind, id, at, data } = r;
        const sealed = data === null ? null : await (await (box ??= openBox(key))).seal(data, about(r));
        statements.push({ key: keyOf(r), statement: { sql: SAVE, args: [kind, id, at, data === null ? 1 : 0, await markOf(r), sealed] } });
      }
      for (const batch of batches(statements, (s) => String(s.statement.args![5] ?? "").length)) {
        const done = await send(batch.map((s) => s.statement));
        const errors = done.flatMap((o) => ("error" in o ? [o.error] : []));
        if (errors.some(isMissingTable)) throw new DatabaseError(GONE);
        // one refused item is its own problem, but a whole group is the database's
        if (errors.length === batch.length && batch.length > 1) throw new DatabaseError(whyFailed(errors[0]));
        failed.push(...batch.flatMap((s, i) => ("error" in done[i] ? [s.key] : [])));
      }
      return failed;
    },
  };
}

interface Row {
  kind: SyncRecord["kind"];
  id: string;
  at: number;
  size: number;
}

/** Groups items so that no request gets too large. A very large item goes alone. */
function batches<T>(items: T[], sizeOf: (item: T) => number): T[][] {
  const out: T[][] = [];
  let size = Infinity;
  for (const item of items) {
    const own = sizeOf(item);
    if (size + own > BATCH_SIZE || out.at(-1)!.length >= BATCH_COUNT) {
      out.push([]);
      size = 0;
    }
    out.at(-1)!.push(item);
    size += own;
  }
  return out;
}
