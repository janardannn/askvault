/** Stand-ins for the server's tests: accounts in memory, people's databases in SQLite files, and an OpenRouter on this computer. */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PAGE, PAGE_NOW } from "@/lib/api";
import { dayOf, lastDays, MOST_ATTEMPTS, type Accounts, type Keeper } from "@/lib/server/accounts";
import { readAddress } from "@/lib/server/address";
import type { Db } from "@/lib/server/client";
import { newDataKey } from "@/lib/server/crypto";
import type { ServerEnv } from "@/lib/server/env";
import { PrismaClient } from "@/lib/server/generated/sqlite/client";
import { OFFERS } from "@/lib/server/me";
import { opener, storePool } from "@/lib/server/pool";
import { Trouble, type Person, type Server } from "@/lib/server/request";
import { storeOn, type Store } from "@/lib/server/store";

/** A folder that goes away at the end of the tests. */
export function tempFolder(): { path: string; remove: () => void } {
  const path = mkdtempSync(join(tmpdir(), "askvault-test-"));
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) };
}

export const sqliteFile = (path: string) => new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${path}` }) }) as unknown as Db;

export function fileStore(path: string, dataKey: Buffer): Store {
  return storeOn("sqlite", { db: Promise.resolve(sqliteFile(path)), cut: () => {} }, dataKey);
}

export const SITE = "https://askvault.example.com";

export const testEnv = (more: Partial<ServerEnv> = {}): ServerEnv => ({
  accountsUrl: "postgresql://nobody:nothing@localhost/none",
  googleId: "made-up-id",
  googleSecret: "made-up-google-secret",
  master: "made up for the tests, 32 or more",
  appUrl: SITE,
  signUps: true,
  owner: null,
  local: false,
  openrouter: "http://127.0.0.1:9",
  ...more,
});

export function memoryAccounts(): Accounts & { keepers: Map<string, Keeper>; attempts: string[]; removed: string[]; signedOut: string[] } {
  const keepers = new Map<string, Keeper>();
  const [attempts, removed, signedOut]: string[][] = [[], [], []];
  const keeper = async (userId: string) => {
    if (removed.includes(userId)) throw new Trouble("signed-out", "This account no longer exists.");
    if (!keepers.has(userId)) keepers.set(userId, { userId, dataKey: newDataKey(), key: null, database: null, activeOn: null });
    return { ...keepers.get(userId)! };
  };
  const change = async (userId: string, data: Partial<Keeper>) => void keepers.set(userId, { ...(await keeper(userId)), ...data });
  return {
    ...{ keepers, attempts, removed, signedOut, keeper },
    setKey: (userId, key) => change(userId, { key }),
    setDatabase: (userId, database) => change(userId, { database }),
    attempt: async (userId, what) => attempts.push(`${userId}/${what}`) > 0 && attempts.filter((a) => a === `${userId}/${what}`).length <= MOST_ATTEMPTS,
    seen: (userId) => change(userId, { activeOn: dayOf(Date.now()) }),
    usage: async () => ({ people: keepers.size, joined: lastDays(new Map()), active: { today: 1, week: 1, month: 1 } }),
    signOut: async (userId) => void signedOut.push(userId),
    remove: async (userId) => {
      removed.push(userId);
      keepers.delete(userId);
    },
  };
}

/** A server on which people are signed in with the cookie `who=<id>`. Their databases are files in the folder, named by the host. */
export function fakeServer(folder: string, people: Record<string, Partial<Person>>, env = testEnv()): Server & { accounts: ReturnType<typeof memoryAccounts> } {
  return {
    env,
    accounts: memoryAccounts(),
    whoIs: async (request) => {
      const id = /(?:^|; )who=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1];
      return id && people[id] ? { id, name: `Person ${id}`, email: `${id}@example.com`, verified: true, ...people[id] } : null;
    },
    storeOf: storePool(async (keeper, database) => {
      const { kind, host } = readAddress(database.address);
      return kind === "sqlite" ? fileStore(join(folder, `${host}.db`), keeper.dataKey) : opener()(keeper, database);
    }),
    signIn: async () => new Response(null, { status: 204 }),
  };
}

OFFERS.push("sqlite"); // the databases here are files, and only this kind can be one
export const databaseAt = (name: string) => `libsql://${name}.turso.io?authToken=token-of-${name}`;

/** A request as askvault's own page makes it. `json` and `body` as in `lib/remote.ts`. */
export function ask(who: string | null, method: string, path: string, { json, body, headers = {} }: { json?: unknown; body?: BodyInit; headers?: Record<string, string> } = {}): Request {
  return new Request(`${SITE}${path}`, {
    method,
    body: json === undefined ? body : JSON.stringify(json),
    headers: { ...(who && { cookie: `who=${who}` }), "sec-fetch-site": "same-origin", [PAGE]: String(PAGE_NOW), ...(method !== "GET" && { origin: SITE }), ...(json !== undefined && { "content-type": "application/json" }), ...headers },
  });
}

/** What a stand-in for OpenRouter was asked. */
export interface Asked {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export async function standIn(answer: (asked: Asked, response: ServerResponse) => void | Promise<void>): Promise<{ url: string; asked: Asked[]; stop: () => void }> {
  const asked: Asked[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const one = { method: request.method!, url: request.url!, headers: request.headers, body };
    asked.push(one);
    await answer(one, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, stop };
}
