/** Addresses of databases: which ones are read, and that none of them leads into somebody's own network. */
import { expect, test } from "vitest";
import { publicIp, readAddress } from "@/lib/server/address";
import { Refused } from "@/lib/server/trouble";

const SECRET = "Sup3r-made-up";

const refusal = (text: string) => {
  try {
    readAddress(text);
  } catch (err) {
    expect(err).toBeInstanceOf(Refused);
    return (err as Refused).message;
  }
  throw new Error(`This was accepted: ${text}`);
};

// ---- reading ------------------------------------------------------------------

test.each([
  [
    "Neon",
    `postgresql://owner:${SECRET}@ep-cool-lake-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`,
    { kind: "postgresql", host: "ep-cool-lake-123456-pooler.eu-central-1.aws.neon.tech", port: 5432, name: "neondb", user: "owner", password: SECRET },
  ],
  [
    "Supabase's pooler",
    `postgres://postgres.abcdefgh:${SECRET}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?pgbouncer=true`,
    { kind: "postgresql", host: "aws-0-eu-central-1.pooler.supabase.com", port: 6543, name: "postgres", user: "postgres.abcdefgh", password: SECRET },
  ],
  [
    "PlanetScale",
    `mysql://abc123:${SECRET}@aws.connect.psdb.cloud/notes?sslaccept=strict`,
    { kind: "mysql", host: "aws.connect.psdb.cloud", port: 3306, name: "notes", user: "abc123", password: SECRET },
  ],
  ["MariaDB", `mariadb://me:${SECRET}@maria.example.com:3307/notes`, { kind: "mysql", host: "maria.example.com", port: 3307, name: "notes", user: "me", password: SECRET }],
  [
    "Azure SQL, as its page shows it",
    `Server=tcp:notes.database.windows.net,1433;Initial Catalog=notes;Persist Security Info=False;User ID=me;Password=${SECRET};MultipleActiveResultSets=False;Encrypt=True;TrustServerCertificate=False;Connection Timeout=30;`,
    { kind: "sqlserver", host: "notes.database.windows.net", port: 1433, name: "notes", user: "me", password: SECRET },
  ],
  [
    "SQL Server, as Prisma writes it",
    `sqlserver://notes.database.windows.net:1433;database=notes;user=me;password={a;b=c}}};encrypt=true`,
    { kind: "sqlserver", host: "notes.database.windows.net", port: 1433, name: "notes", user: "me", password: "a;b=c}" },
  ],
  ["Turso", `libsql://notes-me.aws-eu-west-1.turso.io?authToken=${SECRET}`, { kind: "sqlite", host: "notes-me.aws-eu-west-1.turso.io", port: 443, name: "", user: "", password: SECRET }],
  ["Turso over https", `https://notes-me.turso.io/?authToken=${SECRET}`, { kind: "sqlite", host: "notes-me.turso.io", port: 443, name: "", user: "", password: SECRET }],
])("%s is read right", (_, text, expected) => {
  expect(readAddress(text)).toEqual(expected);
});

test("what people copy along with the address is no problem", () => {
  const address = `postgresql://me:${SECRET}@db.example.com/notes`;
  for (const text of [`  ${address}\n`, `"${address}"`, `psql '${address}'`, `DATABASE_URL="${address}"`, address.replace("db.example.com", "DB.Example.com.")])
    expect(readAddress(text)).toMatchObject({ host: "db.example.com", name: "notes", password: SECRET });
});

test("special characters in the password work, written as they are or encoded", () => {
  for (const password of ["p@ss", "a:b", "a/b", "a?b", "a#b", "100%", "a@b/c?d#e", "ü ñ", "a%zz"]) {
    expect(readAddress(`postgresql://me:${encodeURIComponent(password)}@db.example.com:6000/notes?sslmode=require`)).toMatchObject({ host: "db.example.com", port: 6000, name: "notes", password });
    expect(readAddress(`postgresql://me:${password}@db.example.com:6000/notes?sslmode=require`)).toMatchObject({ host: "db.example.com", port: 6000, user: "me", name: "notes", password });
  }
  // an @ after the question mark doesn't move the password to another host
  expect(readAddress(`postgresql://me:${SECRET}@db.example.com/notes?application_name=a@evil.example.com`)).toMatchObject({ host: "db.example.com", password: SECRET });
});

// ---- refusing -----------------------------------------------------------------

test.each([
  ["", "Paste"],
  ["hello", "address of a database"],
  [`mongodb+srv://me:${SECRET}@cluster0.example.mongodb.net/notes`, "MongoDB"],
  ["file:./notes.db", "file"],
  [`redis://me:${SECRET}@db.example.com`, "address of a database"],
  [`postgresql://me:${SECRET}@db.example.com/notes?sslmode=disable`, "encrypt"],
  [`mysql://me:${SECRET}@db.example.com/notes?ssl=false`, "encrypt"],
  [`Server=db.example.com;Database=notes;User ID=me;Password=${SECRET};Encrypt=False`, "encrypt"],
  [`postgresql://me:${SECRET}@/notes?host=/var/run/postgresql`, "socket"],
  [`postgresql://me:${SECRET}@%2Fvar%2Frun%2Fpostgresql/notes`, "socket"],
  [`mysql://me:${SECRET}@db.example.com/notes?socketPath=/tmp/mysql.sock`, "socket"],
  [`postgresql://db.example.com/notes`, "user name"],
  [`postgresql://me@db.example.com/notes`, "password"],
  [`mysql://me:${SECRET}@db.example.com`, "name of the database"],
  [`postgresql://me:${SECRET}@one.example.com,two.example.com/notes`, "one host"],
  [`postgresql://me:${SECRET}@db.example.com:25/notes`, "port"],
  [`postgresql://me:${SECRET}@db.example.com:99999/notes`, "port"],
  [`Server=db.example.com\\SQLEXPRESS;Database=notes;User ID=me;Password=${SECRET}`, "port"],
  [`libsql://notes.evil.example.com?authToken=${SECRET}`, "Turso"],
  [`libsql://evil-turso.io?authToken=${SECRET}`, "Turso"],
  [`https://turso.io.evil.example.com?authToken=${SECRET}`, "address of a database"],
  ["libsql://notes-me.turso.io", "token"],
  [`libsql://notes-me.turso.io?authToken=a%0d%0aHost:%20evil`, "token"],
  [`libsql://notes-me.turso.io:8080?authToken=${SECRET}`, "Turso"],
  [`libsql://notes-me.turso.io/v2/other?authToken=${SECRET}`, "Turso"],
  [`postgresql://me%00database%00x:${SECRET}@db.example.com/notes`, "characters"],
  [`postgresql://me:${SECRET}@db.example.com/no%0Ates`, "characters"],
  [`postgresql://me:${SECRET}@db.example.com/${"n".repeat(3000)}`, "too long"],
])("%s is refused with a sentence", (text, part) => {
  const said = refusal(text);
  expect(said).toContain(part);
  expect(said).toMatch(/^(askvault|[A-Z]).*[.]$/);
  expect(said).not.toContain(SECRET);
  expect(said).not.toContain("example.com");
});

test("names that only work inside a network are refused before anything is looked up", () => {
  for (const host of ["localhost", "LOCALHOST", "localhost.", "db", "postgres.railway.internal", "nas.local", "x.localhost", "metadata.google.internal"])
    expect(refusal(`postgresql://me:${SECRET}@${host}/notes`)).toMatch(/reached from the internet/);
});

test("on one's own computer, its own databases are fine", () => {
  expect(readAddress("postgresql://me:made-up@127.0.0.1:55450/notes?sslmode=disable", { local: true })).toMatchObject({ host: "127.0.0.1", port: 55450, local: true });
  expect(readAddress("mysql://me:made-up@localhost:55451/notes", { local: true })).toMatchObject({ local: true });
  expect(readAddress(`postgresql://me:${SECRET}@db.example.com/notes`, { local: true }).local).toBeUndefined();
  expect(() => readAddress(`postgresql://me:${SECRET}@192.168.1.5/notes?sslmode=disable`, { local: true })).toThrow(Refused);
});

test("no text takes long to read, however it is made", () => {
  const started = performance.now();
  const pieces = ["a=", "a=&", "@", " ", "{", "}}", "a={", ";", "=", ":", "/", "?a=b", "&a=b", "a", "%", ".", "-", "a.", "\\", ",", "'"];
  for (const start of ["postgresql://", "postgresql://u:p@h?", "postgresql://u:p@h/", "sqlserver://h;", "sqlserver://", "Server=", "Server=h;x={", "libsql://", "https://a", "psql ", ""])
    for (const piece of pieces)
      for (const end of ["", "#", "!", "\n", "@"]) {
        try {
          readAddress(start + piece.repeat(Math.floor(1_900 / piece.length)) + end);
        } catch (err) {
          expect(err).toBeInstanceOf(Refused);
        }
      }
  expect(performance.now() - started).toBeLessThan(2_000);
});

// ---- looking the name up --------------------------------------------------------

const leadsTo = (...ips: string[]) => async () => ips;

test("a public name leads to the one address that was checked", async () => {
  expect(await publicIp("db.example.com", leadsTo("203.0.114.7"))).toBe("203.0.114.7");
  expect(await publicIp("db.example.com", leadsTo("2606:4700::1", "203.0.114.7", "203.0.114.8"))).toBe("203.0.114.7");
  expect(await publicIp("203.0.114.7", leadsTo())).toBe("203.0.114.7"); // an address isn't looked up
});

const INSIDE = [
  "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "127.8.8.8", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.0.0.8", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
  "::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1", "2001::1",
];

test.each(INSIDE)("%s is never connected to, written out or behind a name", async (ip) => {
  await expect(publicIp(ip, leadsTo())).rejects.toThrow(Refused);
  await expect(publicIp("db.example.com", leadsTo(ip))).rejects.toThrow(/reached from the internet/);
  await expect(publicIp("db.example.com", leadsTo("203.0.114.7", ip))).rejects.toThrow(Refused);
  await expect(publicIp("db.example.com", leadsTo(ip, "203.0.114.7"))).rejects.toThrow(Refused);
});

test("other ways to write an internal address don't get through", async () => {
  for (const host of ["2130706433", "0x7f000001", "0177.0.0.1", "127.1", "[::1]", "[::ffff:127.0.0.1]"]) {
    let read;
    try {
      read = readAddress(`postgresql://me:${SECRET}@${host}/notes`).host;
    } catch (err) {
      expect(err).toBeInstanceOf(Refused);
      continue;
    }
    await expect(publicIp(read, leadsTo("127.0.0.1"))).rejects.toThrow(Refused);
  }
});

test("a host with only an IPv6 address gets a sentence that names the pooler", async () => {
  await expect(publicIp("db.abcdefgh.supabase.co", leadsTo("2606:4700::1"))).rejects.toThrow(/pooler/);
});

test("a name that leads nowhere, or can't be looked up, says so without repeating it", async () => {
  await expect(publicIp("nothing.example.com", leadsTo())).rejects.toThrow(/no such host/i);
  const failing = async () => {
    throw new Error("queryA ETIMEOUT nothing.example.com");
  };
  const said = await publicIp("nothing.example.com", failing).catch((err) => err as Error);
  expect(said).toBeInstanceOf(Refused);
  expect(String(said)).not.toContain("example.com");
});
