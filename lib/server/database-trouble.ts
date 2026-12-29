/** Reads what a database driver says about a problem, and says it in askvault's own words. The driver's words can hold addresses, names and contents. */

import { Trouble } from "./trouble";

const SAY = {
  away: "Your database can't be reached right now. It may be asleep or switched off.",
  login: "Your database didn't accept the user name or the password.",
  name: "There is no database with this name at this address.",
  certificate: "The certificate of this database isn't from a known authority or is for another name, so askvault can't be sure whose it is and won't connect.",
  plain: "This database doesn't offer an encrypted connection, so askvault won't use it.",
  rights: "This database user may not do that. askvault needs one that can add a table and write to it.",
  busy: "Your database has too many connections open. Try again in a minute.",
  full: "Your database takes nothing new. It may be full, or set to read only.",
  gone: "askvault's table is missing in your database. Connect the database again in Settings.",
  other: "Your database answered with an error.",
} as const;

export type Why = keyof typeof SAY;

export class DatabaseTrouble extends Trouble {
  constructor(readonly why: Why) {
    super("database", SAY[why]);
    this.name = "DatabaseTrouble";
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Codes and words of the error and of everything it was made from. */
function signsOf(err: any): { codes: Set<string>; words: string } {
  const codes = new Set<string>();
  const words: string[] = [];
  const seen = new Set<unknown>();
  const look = (e: any, depth: number) => {
    if (typeof e === "string") words.push(e.slice(0, 2_000));
    if (!e || typeof e !== "object" || seen.has(e) || depth > 6) return;
    seen.add(e);
    for (const code of [e.code, e.errorCode, e.originalCode, e.kind, e.errno, e.number, e.name]) if (code !== undefined && code !== null) codes.add(String(code));
    for (const said of [e.message, e.originalMessage]) if (typeof said === "string") words.push(said.slice(0, 2_000));
    for (const inner of [e.cause, e.meta, e.driverAdapterError, e.originalError, ...(Array.isArray(e.errors) ? e.errors : [])]) look(inner, depth + 1);
  };
  look(err, 0);
  return { codes, words: words.join("\n").toLowerCase() };
}

const has = ({ codes }: { codes: Set<string> }, ...any: string[]) => any.some((code) => codes.has(code));

// Prisma has codes for these, but not for everything that SQLite says
const either = (signs: ReturnType<typeof signsOf>, codes: string[], words: RegExp) => has(signs, ...codes) || words.test(signs.words);

export const isDuplicate = (err: unknown) => either(signsOf(err), ["P2002", "UniqueConstraintViolation", "SQLITE_CONSTRAINT_PRIMARYKEY"], /unique constraint failed/);
export const isNoTable = (err: unknown) => either(signsOf(err), ["P2021", "TableDoesNotExist", "42P01", "1146", "208"], /no such table/);
/** A table of the same name with other columns. */
export const isOtherTable = (err: unknown) => either(signsOf(err), ["P2022", "ColumnNotFound", "42703", "1054", "207"], /no such column|has no column named/);

export function troubleOf(err: unknown): Trouble {
  if (err instanceof Trouble) return err;
  return new DatabaseTrouble(whyOf(err));
}

function whyOf(err: unknown): Why {
  const signs = signsOf(err);
  const { words } = signs;
  if (isNoTable(err)) return "gone";
  if (/does not support ssl|error establishing an ssl|ssl not enabled|did not negotiate encryption/.test(words) || has(signs, "EENCRYPT", "ER_SERVER_SSL_DISABLED")) return "plain";
  if (/certificate|altname|self.signed/.test(words) || has(signs, "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED")) return "certificate";
  if (has(signs, "P1000", "AuthenticationFailed", "28P01", "28000", "1045", "18456", "ELOGIN") || /password authentication failed|access denied for user|tenant or user not found|status 401/.test(words)) return "login";
  if (has(signs, "P1003", "DatabaseDoesNotExist", "3D000", "1049", "4060")) return "name";
  if (has(signs, "P2037", "TooManyConnections", "53300", "1040", "1203")) return "busy";
  if (has(signs, "P1010", "DatabaseAccessDenied", "42501", "1142", "1044", "1227", "229", "262") || /permission denied/.test(words)) return "rights";
  if (has(signs, "25006", "53100", "1290", "1021", "1114", "1836", "40544", "BLOCKED") || /read.only|disk full|quota|storage limit/.test(words)) return "full";
  if (has(signs, "P1001", "P1002", "P1008", "P1017", "P2024", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "ETIMEOUT", "ESOCKET", "ECONNCLOSED", "DatabaseNotReachable", "ConnectionClosed", "SocketTimeout", "TlsConnectionError", "45028", "AbortError") || /timeout|timed out|terminated|connection.*(closed|ended|lost)|socket|fetch failed|sent too much|aborted/.test(words))
    return "away";
  return "other";
}
