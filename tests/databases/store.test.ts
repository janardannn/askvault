/** A person's database on real servers, over an encrypted connection to an address that was checked before. */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { DatabaseKind } from "@/lib/api";
import type { Address } from "@/lib/server/address";
import { openDatabase, type Way } from "@/lib/server/client";
import { newDataKey } from "@/lib/server/crypto";
import { DatabaseTrouble } from "@/lib/server/database-trouble";
import { openStore } from "@/lib/server/store";
import { storeSuite } from "./suite";

const { TEST_PASSWORD: password = "", TEST_NAME: host = "", TEST_CA = "" } = process.env;
const ca = TEST_CA && readFileSync(TEST_CA, "utf8");

const servers = [
  { title: "Postgres", kind: "postgresql", port: process.env.TEST_POSTGRES_PORT, user: "postgres" },
  { title: "MySQL", kind: "mysql", port: process.env.TEST_MYSQL_PORT, user: "askvault" },
  { title: "SQL Server", kind: "sqlserver", port: process.env.TEST_SQLSERVER_PORT, user: "sa" },
] satisfies { title: string; kind: DatabaseKind; port: string | undefined; user: string }[];

test("at least one server was started", () => {
  expect(servers.some((s) => s.port)).toBe(true);
});

for (const { title, kind, port, user } of servers) {
  if (!port) {
    test.skip(`${title} isn't here`, () => {});
    continue;
  }
  const address = (name: string): Address => ({ kind, host, port: Number(port), name, user, password });
  // of these, only our own servers have the certificate that was made for the tests
  const ours = kind !== "sqlserver" && !(kind === "mysql" && process.env.TEST_MYSQL_OWN_CERTIFICATE);
  const way: Way = ours ? { ip: "127.0.0.1", certified: true, ca } : { ip: "127.0.0.1", certified: false };
  const names = kind === "sqlserver" ? { first: "master", second: "tempdb" } : { first: "first", second: "second" };

  storeSuite(title, async () => ({
    open: (dataKey, which = "first") => openStore(address(names[which]), { dataKey, ...way }),
    run: async (sql) => {
      const { db, cut } = openDatabase(address(names.first), way);
      try {
        const client = await db;
        return sql.startsWith("SELECT") ? await client.$queryRawUnsafe(sql) : (await client.$executeRawUnsafe(sql), []);
      } finally {
        await (await db).$disconnect();
        cut();
      }
    },
  }));

  const why = async (wrong: Partial<Address>, other: Partial<Way> = {}) => {
    const store = openStore({ ...address(names.first), ...wrong }, { dataKey: newDataKey(), ...way, ...other });
    const err = await store.holds().catch((e: unknown) => e);
    await store.close();
    expect(err).toBeInstanceOf(DatabaseTrouble);
    expect(String((err as Error).stack)).not.toMatch(new RegExp(`${password}|127\\.0\\.0\\.1`));
    return (err as DatabaseTrouble).why;
  };

  test(`${title}: what is wrong is said in our own words`, async () => {
    expect(await why({ password: "wrong" })).toBe("login");
    expect(await why({ user: "nobody" })).toBe("login");
    expect(await why({ name: "nothing_here" })).toBe("name");
    expect(await why({ port: 55459 })).toBe("away");
  });

  test.runIf(ours)(`${title}: a certificate that nobody vouches for, or for another name, is refused`, async () => {
    expect(await why({}, { ca: undefined })).toBe("certificate");
    expect(await why({ host: "other.askvault.test" })).toBe("certificate");
    expect(await why({ host: "203.0.114.7" })).toBe("certificate");
    const store = openStore(address(names.first), { dataKey: newDataKey(), ip: "127.0.0.1", certified: false });
    expect(await store.holds()).toMatch(/nothing|other/);
    await store.close();
  });
}
