/**
 * Turso is spoken to over HTTPS. Here a small stand-in answers in its language, with SQLite files behind it,
 * so that the whole way is tried except for the network and Turso itself.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Address } from "@/lib/server/address";
import { openDatabase } from "@/lib/server/client";
import { newDataKey } from "@/lib/server/crypto";
import { openStore } from "@/lib/server/store";
import { guardedFetch } from "@/lib/server/wire";
import { storeSuite } from "./databases/suite";
import { sqliteFile, tempFolder } from "./server-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */

const folder = tempFolder();
afterAll(folder.remove);

const streams = new Map<string, DatabaseSync>();
const TOKEN = "made-up-token";

const toSql = (v: any) => (v.type === "null" ? null : v.type === "integer" ? BigInt(v.value) : v.type === "blob" ? Buffer.from(v.base64, "base64") : v.value);
const fromSql = (v: any) =>
  v === null ? { type: "null" } : typeof v === "bigint" ? { type: "integer", value: String(v) } : typeof v === "number" ? { type: "float", value: v } : v instanceof Uint8Array ? { type: "blob", base64: Buffer.from(v).toString("base64").replace(/=+$/, "") } : { type: "text", value: v };

function run(db: DatabaseSync, { sql, args = [] }: any) {
  const statement = db.prepare(sql);
  statement.setReadBigInts(true);
  const cols = statement.columns().map((c) => ({ name: c.name, decltype: c.type }));
  const rows = cols.length ? statement.all(...args.map(toSql)) : [];
  const { changes, lastInsertRowid } = cols.length ? { changes: 0, lastInsertRowid: 0 } : statement.run(...args.map(toSql));
  return { cols, rows: rows.map((row) => cols.map((c) => fromSql(row[c.name!]))), affected_row_count: Number(changes), last_insert_rowid: String(lastInsertRowid) };
}
const problem = (err: any) => ({ message: `SQLite error: ${err.message}`, code: "SQLITE_ERROR" });

function batch(db: DatabaseSync, steps: any[]) {
  const [step_results, step_errors]: any[][] = [[], []];
  const holds = (c: any): boolean =>
    !c ? true : c.type === "ok" ? !!step_results[c.step] : c.type === "error" ? !!step_errors[c.step] : c.type === "not" ? !holds(c.cond) : c.type === "and" ? c.conds.every(holds) : c.type === "or" ? c.conds.some(holds) : !db.isTransaction;
  for (const { condition, stmt } of steps) {
    let [result, error]: any[] = [null, null];
    if (holds(condition))
      try {
        result = run(db, stmt);
      } catch (err) {
        error = problem(err);
      }
    step_results.push(result);
    step_errors.push(error);
  }
  return { step_results, step_errors };
}

/** https://<name>.turso.io/v2/pipeline */
const turso = vi.fn(async (input: any, init: any): Promise<Response> => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  expect([url.protocol, url.pathname, init.redirect]).toEqual(["https:", "/v2/pipeline", "error"]);
  if (request.headers.get("authorization") !== `Bearer ${TOKEN}`) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const { baton, requests } = (await request.json()) as any;
  const name = baton ?? randomUUID();
  const db = streams.get(name) ?? new DatabaseSync(join(folder.path, `${url.hostname}.db`), { timeout: 5_000 });
  streams.set(name, db);
  let closed = false;
  const results = requests.map((r: any) => {
    try {
      if (r.type === "close") closed = true;
      const result = r.type === "execute" ? run(db, r.stmt) : r.type === "batch" ? batch(db, r.batch.steps) : r.type === "sequence" ? void db.exec(r.sql) : undefined;
      return { type: "ok", response: { type: r.type, ...(result && { result }), ...(r.type === "get_autocommit" && { is_autocommit: !db.isTransaction }) } };
    } catch (err) {
      return { type: "error", error: problem(err) };
    }
  });
  if (closed) {
    db.close();
    streams.delete(name);
  }
  return Response.json({ baton: closed ? null : name, base_url: null, results });
});

beforeEach(() => void vi.stubGlobal("fetch", turso));
afterEach(() => void vi.unstubAllGlobals());

const at = (name: string): Address => ({ kind: "sqlite", host: `${name}.turso.io`, port: 443, name: "", user: "", password: TOKEN });

storeSuite("Turso, by a stand-in", async () => ({
  open: (dataKey, which = "first") => openStore(at(which), { dataKey, ip: null, certified: true }),
  run: async (sql) => {
    const db = sqliteFile(join(folder.path, "first.turso.io.db"));
    try {
      return sql.startsWith("SELECT") ? await db.$queryRawUnsafe(sql) : (await db.$executeRawUnsafe(sql), []);
    } finally {
      await db.$disconnect();
    }
  },
}));

test("a wrong token and a server that is away are told apart", async () => {
  const why = async (address: Address) => openStore(address, { dataKey: newDataKey(), ip: null, certified: true }).holds().catch((e) => e.why);
  expect(await why({ ...at("first"), password: "wrong" })).toBe("login");
  turso.mockRejectedValueOnce(new TypeError("fetch failed"));
  expect(await why(at("first"))).toBe("away");
  turso.mockImplementationOnce(async () => new Response("<html>", { status: 502 }));
  expect(await why(at("first"))).toMatch(/away|other/);
});

test("an answer without end is cut off, and so is everything when the store is closed", async () => {
  const endless = () => new Response(new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new Uint8Array(1_000_000)) }));
  vi.stubGlobal("fetch", async () => endless());
  await expect(guardedFetch(new AbortController().signal, 5_000_000)("https://x.turso.io").then((r) => r.arrayBuffer())).rejects.toThrow("too much");
  const seen: RequestInit[] = [];
  vi.stubGlobal("fetch", async (_: unknown, init: RequestInit) => (seen.push(init), endless()));
  const cut = new AbortController();
  await guardedFetch(cut.signal)("https://x.turso.io", { method: "POST" });
  expect(seen[0]).toMatchObject({ method: "POST", redirect: "error", signal: cut.signal });
});

test("an answer that names another server isn't followed, and that one never gets the token", async () => {
  const asked: string[] = [];
  let next = "";
  const sendsOn = async (input: any, init: any) => {
    const request = new Request(input, init);
    asked.push(new URL(request.url).origin);
    const { requests } = (await request.json()) as any;
    const result = { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null };
    const results = requests.map((r: any) => ({ type: "ok", response: { type: r.type, ...(r.type === "execute" && { result }), ...(r.type === "batch" && { result: { step_results: r.batch.steps.map(() => result), step_errors: r.batch.steps.map(() => null) } }) } }));
    return Response.json({ baton: "b", base_url: next, results });
  };
  vi.stubGlobal("fetch", sendsOn);
  const twice = async (to: string) => {
    [asked.length, next] = [0, to];
    const { db, cut } = openDatabase(at("first"), { ip: null, certified: true });
    const work = await db;
    await work.$transaction(async (tx) => void (await tx.$executeRawUnsafe("SELECT 1"))).finally(cut);
  };
  for (const inside of ["http://169.254.169.254", "https://10.0.0.1", "https://evil.example.com", "http://second.turso.io", "https://turso.io.evil.example.com", "https://second.turso.io:8443"]) {
    await expect(twice(inside)).rejects.toThrow();
    expect(new Set(asked)).toEqual(new Set(["https://first.turso.io"]));
  }
  await twice("https://second.turso.io"); // one of Turso's own
  expect(asked).toContain("https://second.turso.io");
});
