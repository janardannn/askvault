/** Reads the address of a person's database, and makes sure that it leads out into the internet and nowhere else. */

import { Resolver } from "node:dns/promises";
import { BlockList, isIP, isIPv4 } from "node:net";
import type { DatabaseKind } from "@/lib/api";
import { Refused } from "./trouble";

export interface Address {
  kind: DatabaseKind;
  host: string;
  port: number;
  name: string;
  user: string;
  /** For Turso, its token. */
  password: string;
  /** On the same computer, which is only accepted while trying askvault out. */
  local?: true;
}

const SAY = {
  empty: "Paste the address of your database.",
  long: "This address is too long.",
  characters: "This address has characters in it that don't belong there.",
  unknown: "This doesn't look like the address of a database. One starts with postgresql:// or mysql://.",
  mongo: "MongoDB doesn't work with askvault. Use Postgres, MySQL or MariaDB.",
  file: "A database in a file on your computer can't be reached. Use one on the internet, such as Postgres at Neon.",
  plain: "askvault only connects with encryption. Take out the part that turns it off, such as sslmode=disable.",
  socket: "This address leads to a socket on one computer. askvault needs a host name that can be reached from the internet.",
  user: "The user name is missing in this address.",
  password: "The password is missing in this address.",
  name: "The name of the database is missing. It comes after the host, as in host/name.",
  hosts: "This address names several hosts. Give one host.",
  host: "The host in this address isn't written correctly.",
  port: "The port in this address can't be right. Give the number of a port from 1024 to 65535.",
  instance: "askvault can't look up a named instance of SQL Server. Give its port instead, as in host,1433.",
  turso: "For SQLite, askvault works with Turso only. The address looks like libsql://name.turso.io?authToken=….",
  token: "The token is missing or isn't written correctly. The address looks like libsql://name.turso.io?authToken=….",
  inside: "askvault runs on the internet, so your database must be one that can be reached from the internet. This address leads into a private network.",
  ipv6: "This host has only an IPv6 address, which askvault can't reach. With Supabase, copy the address of the pooler instead.",
  nowhere: "There is no such host. Check the address for a typing mistake.",
  lookup: "The host couldn't be looked up just now. Try again in a minute.",
} as const;

const refuse = (what: keyof typeof SAY): never => {
  throw new Refused(SAY[what]);
};

const LONGEST = 2_000;
const LOWEST_PORT = 1024; // no database listens below it, but mail servers and the like do
const PORTS: Record<DatabaseKind, number> = { postgresql: 5432, mysql: 3306, sqlserver: 1433, sqlite: 443 };
const KINDS: Record<string, DatabaseKind> = { postgres: "postgresql", postgresql: "postgresql", mysql: "mysql", mariadb: "mysql", sqlserver: "sqlserver", mssql: "sqlserver", libsql: "sqlite", https: "sqlite" };
const OWN_COMPUTER = /^(localhost|127\.0\.0\.1)$/;
const INSIDE_NAMES = /^[^.]*$|\.(localhost|local|internal|intranet|lan|corp|home|arpa)$/;

export function readAddress(text: string, { local = false } = {}): Address {
  if (text.length > LONGEST) refuse("long");
  const address = text
    .trim()
    .replace(/^(export\s+)?[A-Z][A-Z0-9_]*\s*=\s*(?=["']?[a-z]+:\/\/)/, "")
    .replace(/^psql\s+/, "")
    .replace(/^(["'])(.*)\1$/s, "$2");
  if (!address) refuse("empty");
  const read = readParts(address);
  if ([read.host, read.name, read.user, read.password].some((part) => /[\u0000-\u001f\u007f]/.test(part))) refuse(read.kind === "sqlite" ? "token" : "characters");

  read.host = read.host.toLowerCase().replace(/\.$/, "");
  const own = local && read.kind !== "sqlite" && OWN_COMPUTER.test(read.host);
  if (read.plain && !own) refuse("plain");
  if (read.kind === "sqlite") checkTurso(read);
  else {
    if (!read.user) refuse("user");
    if (!read.password) refuse("password");
    if (!read.name) refuse("name");
    if (!isIP(read.host) && !/^[a-z0-9_]([a-z0-9_.-]*[a-z0-9])?$/.test(read.host)) refuse(read.host.includes(",") ? "hosts" : "host");
    if (!isIP(read.host) && !own && INSIDE_NAMES.test(read.host)) refuse("inside");
  }
  const { kind, host, name, user, password } = read;
  const port = read.port === "" ? PORTS[kind] : /^\d{1,5}$/.test(read.port) ? Number(read.port) : 0;
  if (kind !== "sqlite" && (port < LOWEST_PORT || port > 65_535)) refuse("port");
  return { kind, host, port, name: kind === "sqlite" ? "" : name, user, password, ...(own && { local: true as const }) };
}

interface Parts {
  kind: DatabaseKind;
  host: string;
  port: string;
  name: string;
  user: string;
  password: string;
  /** Asks for a connection without encryption. */
  plain: boolean;
}

function readParts(address: string): Parts {
  if (/^\s*(server|data source|addr|address)\s*=/i.test(address)) return fromPairs("", address);
  const [, scheme = "", rest = ""] = /^([a-z][a-z0-9+]*):(?:\/\/)?(.*)$/is.exec(address) ?? [];
  if (/^mongodb/i.test(scheme)) refuse("mongo");
  if (/^(file|sqlite)$/i.test(scheme)) refuse("file");
  if (/^https$/i.test(scheme) && !/\.turso\.io\b/i.test(rest)) refuse("unknown"); // most likely the page about the database
  const kind: DatabaseKind | undefined = KINDS[scheme.toLowerCase()];
  if (!kind || !address.startsWith("://", scheme.length)) return refuse("unknown");
  if (kind === "sqlserver" && /^[^@]*;/.test(rest)) return fromPairs(rest.slice(0, rest.indexOf(";")), rest.slice(rest.indexOf(";") + 1));
  return fromUrl(kind, rest);
}

const AS_IT_SHOULD_BE = /^([^/?#]*)@([^@/?#]*)(\/[^@?#]*)?(?:\?((?:[\w.-]+=[^&#]*(?:&[\w.-]+=[^&#]*)*&?)?))?$/;
const ODD_PASSWORD = /^(.*)@([^@/?#]*)(\/[^@?#]*)?(?:\?([^@]*))?$/s; // it has one of @ / ? # in it
const NO_LOGIN = /^()([^@/?#]*)(\/[^@?#]*)?(?:\?([^@]*))?$/;

/** By hand, because many people paste a password with characters that an address may not have. */
function fromUrl(kind: DatabaseKind, rest: string): Parts {
  const [, login = "", where = "", path = "", query = ""] = AS_IT_SHOULD_BE.exec(rest) ?? ODD_PASSWORD.exec(rest) ?? NO_LOGIN.exec(rest) ?? refuse("unknown");
  const params = new Map([...new URLSearchParams(query)].map(([name, value]) => [name.toLowerCase(), value]));
  const host = decoded(where.replace(/:[^:\]]*$/, ""));
  if (host.startsWith("/") || (!host && /^\//.test(params.get("host") ?? "")) || [...params.keys()].some((name) => /^(unix_?)?socket(path)?$/.test(name))) refuse("socket");
  const colon = login.indexOf(":");
  return {
    kind,
    host: host.replace(/^\[(.*)\]$/, "$1"),
    port: /:([^:\]]*)$/.exec(where)?.[1] ?? "",
    name: kind === "sqlite" ? path : decoded(path.slice(1)),
    user: decoded(colon < 0 ? login : login.slice(0, colon)),
    password: kind === "sqlite" ? (params.get("authtoken") ?? "") : colon < 0 ? "" : decoded(login.slice(colon + 1)),
    plain: turnedOff(params),
  };
}

/** `Server=host,1433;Database=…`, and Prisma's `host:1433;database=…`. A value in braces may hold a semicolon. */
function fromPairs(where: string, text: string): Parts {
  const pairs = new Map<string, string>();
  for (let at = 0; at < text.length; ) {
    const is = text.indexOf("=", at);
    if (is < 0) break;
    const name = text.slice(at, is).replace(/^[\s;]+/, "").trim().toLowerCase();
    const [value, end] = valueFrom(text, is + 1);
    pairs.set(name, value);
    at = end + 1;
  }
  const get = (...names: string[]) => names.map((name) => pairs.get(name)).find((value) => value !== undefined) ?? "";
  const server = (where || get("server", "data source", "addr", "address")).replace(/^tcp:/i, "");
  if (server.includes("\\")) refuse("instance");
  const [, host = server, port = ""] = /^(.*?)\s*[,:]\s*(\d*)$/.exec(server) ?? [];
  return { kind: "sqlserver", host, port: port || get("port"), name: get("database", "initial catalog"), user: get("user", "user id", "uid", "username"), password: get("password", "pwd"), plain: turnedOff(pairs) };
}

/** The value that starts here, and where the semicolon after it is. */
function valueFrom(text: string, start: number): [string, number] {
  const semicolon = (from: number) => {
    const at = text.indexOf(";", from);
    return at < 0 ? text.length : at;
  };
  const open = start + /^\s*/.exec(text.slice(start))![0].length;
  if (text[open] !== "{") return [text.slice(start, semicolon(start)).trim(), semicolon(start)];
  let value = "";
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] !== "}") value += text[i];
    else if (text[i + 1] === "}") value += text[i++];
    else return [value, semicolon(i)];
  }
  return refuse("characters");
}

export const TURSO = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.turso\.io$/;

function checkTurso({ host, port, name, password }: Parts) {
  if (!TURSO.test(host) || !/^(443)?$/.test(port) || !/^\/?$/.test(name)) refuse("turso");
  if (!/^[\w.~+/=-]+$/.test(password)) refuse("token");
}

const turnedOff = (params: Map<string, string>) =>
  /^disabled?$/i.test(params.get("sslmode") ?? params.get("ssl-mode") ?? "") || ["ssl", "tls", "usessl", "encrypt"].some((name) => /^(false|0|no|off|disabled?)$/i.test(params.get(name) ?? ""));

/** As it is when it wasn't encoded after all. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

// ---- where it leads -------------------------------------------------------------

const inside = new BlockList();
for (const range of ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"]) {
  const [net, bits] = range.split("/");
  inside.addSubnet(net, Number(bits), "ipv4");
}
// of IPv6 only 2000::/3 is out in the internet, and these parts of it stand for something else
const outside6 = new BlockList();
outside6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) inside.addSubnet(net, bits, "ipv6");

function isPublic(ip: string): boolean {
  if (isIPv4(ip)) return !inside.check(ip, "ipv4");
  return isIP(ip) === 6 && outside6.check(ip, "ipv6") && !inside.check(ip, "ipv6");
}

/** Asks the name servers itself. The system's own way can't be stopped, and a slow one would hold up everybody. */
async function lookUp(host: string): Promise<string[]> {
  const resolver = new Resolver({ timeout: 3_000, tries: 2 });
  const none = (err: NodeJS.ErrnoException) => {
    if (err.code === "ENOTFOUND" || err.code === "ENODATA") return [];
    throw err;
  };
  const [four, six] = await Promise.all([resolver.resolve4(host).catch(none), resolver.resolve6(host).catch(() => [])]);
  return [...four, ...six];
}

/** The address to connect to. It has to be this one, because the name could lead somewhere else a moment later. */
export async function publicIp(host: string, lookup: (host: string) => Promise<string[]> = lookUp): Promise<string> {
  const ips = isIP(host) ? [host] : await lookup(host).catch(() => refuse("lookup"));
  if (!ips.length) refuse("nowhere");
  if (!ips.every(isPublic)) refuse("inside");
  return ips.find((ip) => isIPv4(ip)) ?? refuse("ipv6");
}
