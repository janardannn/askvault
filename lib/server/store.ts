/**
 * A person's own database: one table of sealed rows, each with a version.
 * The database sees kinds, ids, sizes and times, and nothing of what is in them.
 */

import { promisify } from "node:util";
import { constants, gunzip, gzip } from "node:zlib";
import type { DatabaseKind, MoveStep } from "@/lib/api";
import type { Address } from "./address";
import { openDatabase, type Db, type Opened, type Way } from "./client";
import { open, seal, Unreadable } from "./crypto";
import { DatabaseTrouble, isDuplicate, isNoTable, isOtherTable, troubleOf } from "./database-trouble";
import { dropStatement, headsQuery, statementsFor } from "./tables";
import { Refused, Trouble } from "./trouble";

export { statementsFor };

export interface Row {
  kind: string;
  id: string;
  version: number;
  at: number;
  gone: boolean;
  /** Null when it is gone. Null as well when it can't be opened, because it was damaged or swapped: then `gone` is false. */
  body: Uint8Array | null;
}

export interface Store {
  /** "other" is the data of another account, or a table of the same name that isn't askvault's. */
  holds(): Promise<"nothing" | "yours" | "other">;
  /** Whether the table is there, whoever it belongs to. */
  ready(): Promise<boolean>;
  setUp(opts?: { erase?: boolean }): Promise<void>;
  /** The last saved first. */
  versions(kinds: string[]): Promise<Omit<Row, "body">[]>;
  /** Those that exist, the last saved first. */
  read(kind: string, ids: string[]): Promise<Row[]>;
  /** The same a page at a time, for everything of these kinds or only for these ids. */
  each(kinds: string[], ids?: string[]): AsyncIterable<Row>;
  save(row: { kind: string; id: string; base: number; body: Uint8Array | null; token: string }): Promise<{ ok: true; version: number; at: number } | { ok: false; now: Row | null }>;
  /** Written once. A second time does nothing. */
  add(kind: string, id: string, body: Uint8Array): Promise<void>;
  /** Really deletes, and leaves no mark. */
  drop(kind: string, ids?: string[]): Promise<void>;
  /** Removes the table with everything in it. */
  wipe(): Promise<void>;
  /** Everything, still sealed, because the key stays the same. What was saved last wins. */
  copyTo(other: Store, onStep: (step: MoveStep) => void): Promise<void>;
  close(): Promise<void>;
}

const OWNER = { kind: "meta", id: "owner" };
const PAGE = { rows: 100, bytes: 8_000_000 };
const LARGEST_UNPACKED = 64_000_000;
/** An answer that takes longer isn't waited for. A sleeping database needs a few seconds. */
const LONGEST_WAIT = 40_000;
/** So that one copy ends, also while another tab keeps saving. */
const MOST_ROUNDS = 5;

/** A row without its body, and how large that is. */
type Head = Omit<Row, "body"> & { token: string; size: number };
type Sealed = Omit<Row, "body"> & { token: string; body: Uint8Array | null };

const key = ({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`;
const lastFirst = (a: Head, b: Head) => b.at - a.at || (key(a) < key(b) ? -1 : 1);

// ---- what is in a body ----------------------------------------------------------

const [AS_IT_IS, PACKED] = [0, 1];
const pack = promisify<Uint8Array, { level: number }, Buffer>(gzip);
const unpack = promisify<Uint8Array, { maxOutputLength: number }, Buffer>(gunzip);

async function sealBody(dataKey: Buffer, row: { kind: string; id: string }, body: Uint8Array, packed: boolean) {
  const inner = packed ? await pack(body, { level: constants.Z_BEST_SPEED + 4 }) : body;
  return seal(dataKey, key(row), Buffer.concat([Uint8Array.of(packed ? PACKED : AS_IT_IS), inner]));
}

async function openBody(dataKey: Buffer, row: { kind: string; id: string }, body: Uint8Array): Promise<Uint8Array> {
  const plain = open(dataKey, key(row), body);
  return plain[0] === PACKED ? unpack(plain.subarray(1), { maxOutputLength: LARGEST_UNPACKED }) : plain.subarray(1);
}

// ---- the store --------------------------------------------------------------------

export function openStore(address: Address, opts: { dataKey: Buffer } & Way): Store {
  return storeOn(address.kind, openDatabase(address, opts), opts.dataKey);
}

/** On a database that is open already. */
export const storeOn = (kind: DatabaseKind, opened: Opened, dataKey: Buffer): Store => new PrismaStore(kind, opened, dataKey);

class PrismaStore implements Store {
  readonly #kind: DatabaseKind;
  readonly #opened: Opened;
  readonly #dataKey: Buffer;

  constructor(kind: DatabaseKind, opened: Opened, dataKey: Buffer) {
    this.#kind = kind;
    this.#opened = opened;
    this.#dataKey = dataKey;
    opened.db.catch(() => {}); // told to whoever asks for something
  }

  /** Every question to the database goes through here. What comes out of it is never the database's own words. */
  async #ask<T>(work: (db: Db) => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new DatabaseTrouble("away"));
        this.#opened.cut();
      }, LONGEST_WAIT);
    });
    try {
      return await Promise.race([this.#opened.db.then(work), late]);
    } catch (err) {
      throw troubleOf(err);
    } finally {
      clearTimeout(timer);
    }
  }

  async holds() {
    return this.#ask(async ({ item }) => {
      try {
        const owner = await item.findUnique({ where: { kind_id: OWNER } });
        if (!owner) return (await item.findFirst({ select: { kind: true } })) ? "other" : "nothing";
        if (owner.body) open(this.#dataKey, key(OWNER), owner.body);
        return owner.body ? "yours" : "other";
      } catch (err) {
        if (isNoTable(err)) return "nothing";
        if (isOtherTable(err) || err instanceof Unreadable) return "other";
        throw err;
      }
    });
  }

  ready(): Promise<boolean> {
    return this.#ask(async ({ item }) => {
      try {
        await item.findFirst({ select: { kind: true } });
        return true;
      } catch (err) {
        if (isNoTable(err)) return false;
        if (isOtherTable(err)) return true;
        throw err;
      }
    });
  }

  async setUp({ erase = false } = {}) {
    const holds = await this.holds();
    if (holds === "yours") return;
    if (holds === "other") {
      if (!erase) throw new Refused("This database holds the data of another askvault account.");
      await this.wipe();
    }
    if (!(await this.ready())) await this.#ask((db) => this.#makeTable(db));
    const body = seal(this.#dataKey, key(OWNER), Buffer.from("askvault"));
    await this.#ask((db) => this.#insert(db, [{ ...OWNER, version: 1, at: Date.now(), token: "", gone: false, body }]));
    // another account could have come first, a moment ago
    if ((await this.holds()) !== "yours") throw new Refused("This database holds the data of another askvault account.");
  }

  async #makeTable(db: Db) {
    try {
      for (const statement of statementsFor(this.#kind)) await db.$executeRawUnsafe(statement);
    } catch (err) {
      if (!(await this.ready())) throw err; // made twice at once is fine
    }
  }

  /** False when one of them is there already. */
  async #insert(db: Db, rows: Sealed[]): Promise<boolean> {
    try {
      await db.item.createMany({ data: rows.map((row) => ({ ...row, at: BigInt(row.at), body: row.body as Uint8Array<ArrayBuffer> | null })) });
      return true;
    } catch (err) {
      if (isDuplicate(err)) return false;
      throw err;
    }
  }

  /** `kinds` empty means all of them. The database gives numbers and truths in ways of its own. */
  async #heads(kinds: string[], ids: string[] = []): Promise<Head[]> {
    const rows = await this.#ask((db) => db.$queryRawUnsafe<Record<string, unknown>[]>(headsQuery(this.#kind, kinds.length, ids.length), ...kinds, ...ids));
    return rows
      .map((r) => ({ kind: String(r.kind), id: String(r.id), version: Number(r.version), at: Number(r.at), token: String(r.token), gone: !!Number(r.gone), size: Number(r.size ?? 0) }))
      .sort(lastFirst);
  }

  /** The rows of these heads, as they are now, in the same order. One that has vanished since is left out. */
  async *#pages(heads: Head[], most = PAGE): AsyncGenerator<Sealed[]> {
    for (let from = 0; from < heads.length; ) {
      let [to, bytes] = [from, 0];
      while (to < heads.length && to - from < most.rows && (to === from || bytes + heads[to].size <= most.bytes)) bytes += heads[to++].size;
      const page = heads.slice(from, to);
      const kinds = [...new Set(page.map((head) => head.kind))];
      const where = { OR: kinds.map((kind) => ({ kind, id: { in: page.filter((head) => head.kind === kind).map((head) => head.id) } })) };
      const rows = await this.#ask((db) => db.item.findMany({ where }));
      const found = new Map(rows.map((row) => [key(row), { ...row, at: Number(row.at) }]));
      yield page.flatMap((head) => found.get(key(head)) ?? []);
      from = to;
    }
  }

  async #toRow({ token: _, ...row }: Sealed): Promise<Row> {
    const body = row.gone || !row.body ? null : await openBody(this.#dataKey, row, row.body).catch(() => null);
    return { ...row, body };
  }

  async versions(kinds: string[]) {
    if (!kinds.length) return [];
    return (await this.#heads(kinds)).map(({ size: _, token: __, ...row }) => row);
  }

  async read(kind: string, ids: string[]) {
    const rows: Row[] = [];
    for await (const row of this.each([kind], ids)) rows.push(row);
    return rows;
  }

  async *each(kinds: string[], ids?: string[]): AsyncGenerator<Row> {
    if (!kinds.length || ids?.length === 0) return;
    for await (const page of this.#pages(await this.#heads(kinds, ids))) for (const row of page) yield this.#toRow(row);
  }

  async save({ kind, id, base, body, token }: Parameters<Store["save"]>[0]) {
    const at = Date.now();
    const row: Sealed = { kind, id, version: base + 1, at, token, gone: body === null, body: body && (await sealBody(this.#dataKey, { kind, id }, body, true)) };
    const saved = await this.#ask(async (db) => {
      if (base === 0) return this.#insert(db, [row]);
      const { count } = await db.item.updateMany({ where: { kind, id, version: base }, data: { version: row.version, at: BigInt(at), token, gone: row.gone, body: row.body as Uint8Array<ArrayBuffer> | null } });
      return count === 1;
    });
    if (saved) return { ok: true as const, version: row.version, at };
    const there = await this.#ask(({ item }) => item.findUnique({ where: { kind_id: { kind, id } } }));
    if (!there) return { ok: false as const, now: null };
    // the answer to this very save was lost, and it came again
    if (there.token === token) return { ok: true as const, version: there.version, at: Number(there.at) };
    return { ok: false as const, now: await this.#toRow({ ...there, at: Number(there.at) }) };
  }

  async add(kind: string, id: string, body: Uint8Array) {
    const row = { kind, id, version: 1, at: Date.now(), token: "", gone: false, body: await sealBody(this.#dataKey, { kind, id }, body, false) };
    await this.#ask((db) => this.#insert(db, [row]));
  }

  async drop(kind: string, ids?: string[]) {
    if (ids?.length === 0) return;
    await this.#ask(({ item }) => item.deleteMany({ where: { kind, ...(ids && { id: { in: ids } }) } }));
  }

  async wipe() {
    if (await this.ready()) await this.#ask((db) => db.$executeRawUnsafe(dropStatement(this.#kind)));
  }

  async copyTo(other: Store, onStep: (step: MoveStep) => void) {
    if (!(other instanceof PrismaStore)) throw new Error("Only a store of the same kind can take sealed rows.");
    for (let round = 0; ; round++) {
      const [heads, there] = [await this.#heads([]), new Map((await other.#heads([])).map((head) => [key(head), head]))];
      const missing = heads.filter((head) => !((there.get(key(head))?.at ?? -1) >= head.at));
      const step = { done: heads.length - missing.length, total: heads.length };
      onStep({ ...step });
      if (!missing.length) return;
      if (round === MOST_ROUNDS) throw new Trouble("database", "Not everything arrived in the new database, so askvault stays with the old one. Try again.");
      for await (const page of this.#pages(missing, { rows: PAGE.rows, bytes: PAGE.bytes / 2 })) {
        await other.#take(page, there);
        onStep({ ...step, done: (step.done += page.length) });
      }
    }
  }

  async #take(rows: Sealed[], there: ReadonlyMap<string, Head>) {
    const fresh = rows.filter((row) => !there.has(key(row)));
    await this.#ask(async (db) => {
      const together = fresh.length > 0 && (await this.#insert(db, fresh));
      for (const row of together ? rows.filter((r) => !fresh.includes(r)) : rows) {
        const { kind, id, body, ...rest } = row;
        // a tab that knows the version there must notice that it isn't the same any more
        const version = Math.max(row.version, (there.get(key(row))?.version ?? 0) + 1);
        const data = { ...rest, at: BigInt(row.at), version, body: body as Uint8Array<ArrayBuffer> | null };
        const { count } = await db.item.updateMany({ where: { kind, id, at: { lt: BigInt(row.at) } }, data });
        if (!count) await this.#insert(db, [row]);
      }
    });
  }

  async close() {
    const db = await this.#opened.db.catch(() => null);
    await Promise.race([db?.$disconnect().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 2_000).unref())]);
    this.#opened.cut();
  }
}
