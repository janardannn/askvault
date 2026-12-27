/** Talks to the user's own Turso (libSQL) database over HTTPS, straight from the browser. */

export interface DatabaseConfig {
  url: string;
  token: string;
}

export interface Statement {
  sql: string;
  args?: (string | number | null)[];
}

type Cell = string | number | null;
/** Rows, or the reason this one statement failed. */
export type Outcome = { rows: Cell[][] } | { error: string };

const TIMEOUT = 30_000;

/** A problem written for the user. */
export class DatabaseError extends Error {
  override name = "DatabaseError";
}

/** Only about the contents of this one request. */
export class TooLarge extends DatabaseError {}

const CHECK_ADDRESS = "Check the address. In Turso it starts with libsql://.";

/** The address to send requests to. Only ever encrypted, except on this computer. */
export function databaseAddress(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim().replace(/^libsql:/i, "https:"));
  } catch {
    throw new DatabaseError(`That isn't a database address. ${CHECK_ADDRESS}`);
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
  if (url.protocol === "http:" && !local)
    throw new DatabaseError("Use an address that starts with https:// or libsql://, so nothing travels unprotected.");
  if (!["https:", "http:"].includes(url.protocol)) throw new DatabaseError(`That isn't a database address. ${CHECK_ADDRESS}`);
  return url.origin;
}

export const databaseName = (url: string) => new URL(databaseAddress(url)).host;

/** Runs statements in order. One that fails doesn't stop the others. */
export async function execute(cfg: DatabaseConfig, statements: Statement[], signal?: AbortSignal): Promise<Outcome[]> {
  const address = databaseAddress(cfg.url);
  // anything else can't be sent, and Chrome would report it as a connection problem
  if (!/^[\x21-\x7e]+$/.test(cfg.token)) throw new DatabaseError("That isn't a token. Copy it again from Turso.");
  const requests = [
    ...statements.map(({ sql, args = [] }) => ({ type: "execute", stmt: { sql, args: args.map(toValue) } })),
    { type: "close" },
  ];
  const limit = AbortSignal.timeout(TIMEOUT);
  let res: Response;
  try {
    res = await fetch(`${address}/v2/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ requests }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
  } catch {
    if (signal?.aborted) throw new DatabaseError("Stopped.");
    if (limit.aborted) throw new DatabaseError("The database took too long to answer. It may be asleep. Try again in a minute.");
    throw new DatabaseError(await whyUnreachable(address));
  }
  if (res.status === 413) throw new TooLarge("This was too large for the database to accept.");
  if (!res.ok) throw new DatabaseError(whyRefused(res.status, await res.text().catch(() => "")));

  const answer = (await res.json().catch(() => null)) as { results?: unknown } | null;
  if (!Array.isArray(answer?.results))
    throw new DatabaseError(`Something answered at this address, but it isn't a Turso database. ${CHECK_ADDRESS}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (answer.results as any[]).slice(0, statements.length).map((r): Outcome =>
    r?.type === "ok"
      ? { rows: (r.response?.result?.rows ?? []).map((row: Value[]) => row.map(fromValue)) }
      : { error: String(r?.error?.message ?? "Unknown error") },
  );
}

/** Like execute, for when every statement has to work. */
export async function query(cfg: DatabaseConfig, statements: Statement[], signal?: AbortSignal): Promise<Cell[][][]> {
  return (await execute(cfg, statements, signal)).map((o) => {
    if ("error" in o) throw new DatabaseError(whyFailed(o.error));
    return o.rows;
  });
}

interface Value {
  type: "null" | "integer" | "float" | "text" | "blob";
  value?: string | number;
}

function toValue(v: string | number | null): Value {
  if (v === null) return { type: "null" };
  // integers travel as text, because they can be larger than JSON numbers allow
  return typeof v === "number" ? { type: "integer", value: String(v) } : { type: "text", value: v };
}

const fromValue = (v: Value): Cell => (v.type === "integer" ? Number(v.value) : (v.value ?? null));

// ---- explaining trouble -----------------------------------------------------

/**
 * Chrome hides why a request failed. A second one that carries nothing and
 * can't be read still shows whether anything is there.
 */
async function whyUnreachable(address: string): Promise<string> {
  if (globalThis.navigator?.onLine === false) return "You're offline. Your chats are safe in this browser and will be copied later.";
  try {
    await fetch(address, { mode: "no-cors", credentials: "omit", signal: AbortSignal.timeout(10_000) });
  } catch {
    return `Couldn't reach the database. ${CHECK_ADDRESS} If it is right, check your connection.`;
  }
  return "The server is there, but Chrome wasn't allowed to read its answer. Most often the address has a typing mistake. If it is right, the database doesn't accept requests from websites (CORS).";
}

const ASLEEP = /sleep|archiv|suspend|paused|hibernat|waking/i;

function whyRefused(status: number, body: string): string {
  if (ASLEEP.test(body) || status === 502 || status === 503 || status === 504)
    return "The database isn't answering. It may be asleep: open it in Turso to wake it, then try again.";
  if (status === 401 || status === 403)
    return "The database rejected this token. Create a new one in Turso and connect again.";
  if (status === 404) return `There is no database at this address. ${CHECK_ADDRESS}`;
  if (status === 429) return "The database is getting too many requests. Try again in a minute.";
  return `The database answered with an error (${status}). Try again in a minute.`;
}

export const isMissingTable = (error: string) => /no such table/i.test(error);

export function whyFailed(error: string): string {
  if (/forbidden|read.?only|not authorized|permission/i.test(error))
    return "This token can't change the database. Create one with read and write access in Turso.";
  if (ASLEEP.test(error)) return "The database is asleep. Open it in Turso to wake it, then try again.";
  if (/quota|limit|blocked|full/i.test(error)) return "The database has reached a limit of its Turso plan. Check it in Turso.";
  return `The database couldn't do this (${error.slice(0, 200)}).`;
}
