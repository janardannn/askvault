/** What the site knows about a person: who they are, and their key and database address, sealed. */

import { PrismaPg } from "@prisma/adapter-pg";
import type { DatabaseKind, Usage } from "@/lib/api";
import { keyFrom, newDataKey, open, seal } from "./crypto";
import type { ServerEnv } from "./env";
import { Prisma, PrismaClient } from "./generated/accounts/client";
import { Trouble } from "./trouble";

export interface Keeper {
  userId: string;
  /** Encrypts everything in this person's database. */
  dataKey: Buffer;
  key: { value: string; connected: boolean; expiresAt: number | null } | null;
  database: { address: string; kind: DatabaseKind; host: string; certified: boolean } | null;
  /** The last day they were here, as "2026-12-29". */
  activeOn: string | null;
}

export interface Accounts {
  /** Made on first use. */
  keeper(userId: string): Promise<Keeper>;
  setKey(userId: string, key: Keeper["key"]): Promise<void>;
  setDatabase(userId: string, database: Keeper["database"]): Promise<void>;
  /** Counts a try. False when there were 10 in the last hour. */
  attempt(userId: string, what: "database" | "key"): Promise<boolean>;
  /** Remembers that they were here today. */
  seen(userId: string): Promise<void>;
  usage(): Promise<Usage>;
  /** Ends every session, on every computer. */
  signOut(userId: string): Promise<void>;
  /** The person, and everything the site has of them. Not their own database. */
  remove(userId: string): Promise<void>;
}

export const MOST_ATTEMPTS = 10;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Days are those of UTC, wherever the server is. */
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The last 30 days, the oldest first, with a 0 for those when nobody joined. */
export function lastDays(counts: ReadonlyMap<string, number>, now = Date.now()): Usage["joined"] {
  return Array.from({ length: 30 }, (_, i) => dayOf(now - (29 - i) * DAY)).map((day) => ({ day, count: counts.get(day) ?? 0 }));
}

const known = globalThis as { askvaultAccounts?: { url: string; db: PrismaClient } };

/**
 * One client for as long as the server runs. It works through a pooler that shares connections out,
 * since nothing here depends on two queries having the same one.
 */
export function accountsDb({ accountsUrl }: ServerEnv): PrismaClient {
  if (known.askvaultAccounts?.url !== accountsUrl) {
    const adapter = new PrismaPg({ connectionString: accountsUrl, max: 5, connectionTimeoutMillis: 15_000, query_timeout: 15_000, idleTimeoutMillis: 30_000 });
    known.askvaultAccounts = { url: accountsUrl, db: new PrismaClient({ adapter, errorFormat: "minimal" }) };
  }
  return known.askvaultAccounts.db;
}

export function prismaAccounts(env: ServerEnv, db = accountsDb(env)): Accounts {
  const wrap = keyFrom(env.master, "wrap");
  const sealed = (userId: string, what: string, value: unknown) => (value === null ? null : seal(wrap, `${userId}/${what}`, Buffer.from(JSON.stringify(value))));
  const opened = <T>(userId: string, what: string, bytes: Uint8Array | null): T | null =>
    bytes && (JSON.parse(open(wrap, `${userId}/${what}`, bytes).toString()) as T);

  async function keeper(userId: string): Promise<Keeper> {
    const row = (await db.keeper.findUnique({ where: { userId } })) ?? (await make(userId));
    return {
      userId,
      dataKey: open(wrap, `${userId}/data-key`, row.dataKey),
      key: opened(userId, "api-key", row.key),
      database: opened(userId, "database", row.database),
      activeOn: row.activeOn && dayOf(row.activeOn.getTime()),
    };
  }

  async function make(userId: string) {
    // of two first requests at once only one may make the data key, or the other's would be lost
    await db.keeper.createMany({ data: [{ userId, dataKey: seal(wrap, `${userId}/data-key`, newDataKey()) }], skipDuplicates: true }).catch((err) => {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") throw new Trouble("signed-out", "This account no longer exists.");
      throw err;
    });
    return db.keeper.findUniqueOrThrow({ where: { userId } });
  }

  const change = async (userId: string, data: Prisma.KeeperUpdateInput) => {
    await keeper(userId);
    await db.keeper.update({ where: { userId }, data });
  };

  return {
    keeper,
    setKey: (userId, key) => change(userId, { key: sealed(userId, "api-key", key) }),
    setDatabase: (userId, database) => change(userId, { database: sealed(userId, "database", database) }),

    async attempt(userId, what) {
      const since = new Date(Date.now() - HOUR);
      await db.attempt.deleteMany({ where: { userId, what, at: { lt: since } } });
      // counted after it is written down, so that many at once can't slip through
      const { id } = await db.attempt.create({ data: { userId, what, at: new Date() } });
      if ((await db.attempt.count({ where: { userId, what, at: { gte: since } } })) <= MOST_ATTEMPTS) return true;
      await db.attempt.deleteMany({ where: { id } });
      return false;
    },

    async seen(userId) {
      const today = new Date(dayOf(Date.now()));
      await db.keeper.updateMany({ where: { userId, OR: [{ activeOn: null }, { activeOn: { lt: today } }] }, data: { activeOn: today } });
    },

    async usage() {
      const now = Date.now();
      const since = (days: number) => ({ where: { activeOn: { gte: new Date(dayOf(now - (days - 1) * DAY)) } } });
      const [people, joined, today, week, month] = await Promise.all([
        db.user.count(),
        db.$queryRaw<{ day: string; count: number }[]>`SELECT to_char("createdAt", 'YYYY-MM-DD') AS "day", count(*)::int AS "count" FROM "User" WHERE "createdAt" >= ${new Date(dayOf(now - 29 * DAY))} GROUP BY 1`,
        db.keeper.count(since(1)),
        db.keeper.count(since(7)),
        db.keeper.count(since(30)),
      ]);
      return { people, joined: lastDays(new Map(joined.map((j) => [j.day, j.count])), now), active: { today, week, month } };
    },

    signOut: async (userId) => void (await db.session.deleteMany({ where: { userId } })),
    // the rest goes with the person
    remove: async (userId) => void (await db.user.deleteMany({ where: { id: userId } })),
  };
}
