/** The accounts database on a real Postgres. */
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { accountsDb, dayOf, MOST_ATTEMPTS, prismaAccounts, type Accounts } from "@/lib/server/accounts";
import type { ServerEnv } from "@/lib/server/env";

const { TEST_POSTGRES_PORT: port, TEST_POSTGRES_CONTAINER: container, TEST_PASSWORD: password } = process.env;
const accountsUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/accounts`;
const env: ServerEnv = { accountsUrl, googleId: "id", googleSecret: "secret", master: "made up for the tests, 32 or more", appUrl: "http://localhost:3000", signUps: true, owner: null, local: false, openrouter: "" };

const there = test.runIf(port);
let accounts: Accounts;
const db = () => accountsDb(env);
const person = async (createdAt = new Date()) => {
  const id = randomUUID();
  await db().user.create({ data: { id, name: "Made Up", email: `${id}@example.com`, createdAt } });
  return id;
};

beforeAll(() => {
  if (!port) return;
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, ACCOUNTS_DATABASE_URL: accountsUrl, ACCOUNTS_DATABASE_URL_UNPOOLED: "" }, stdio: "ignore" });
  accounts = prismaAccounts(env);
});
afterAll(async () => port && (await db().$disconnect()));

there("the migrations make exactly what the schema describes", () => {
  const { status, stdout } = spawnSync("npx", ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/accounts/schema.prisma", "--exit-code"], { encoding: "utf8", env: { ...process.env, ACCOUNTS_DATABASE_URL: accountsUrl, ACCOUNTS_DATABASE_URL_UNPOOLED: "" } });
  expect(stdout).toMatch(/no difference/i);
  expect(status).toBe(0);
});

there("two first requests at once get the same data key", async () => {
  const id = await person();
  const keepers = await Promise.all(Array.from({ length: 8 }, () => accounts.keeper(id)));
  expect(new Set(keepers.map((k) => k.dataKey.toString("hex"))).size).toBe(1);
  expect(keepers[0]).toMatchObject({ userId: id, key: null, database: null, activeOn: null });
});

there("key and address come back, and can't be read in the database or under another name", async () => {
  const [id, other] = [await person(), await person()];
  const key = { value: "sk-or-v1-made-up", connected: true, expiresAt: 5 };
  const database = { address: "postgresql://u:hidden@db.example.com/d", kind: "postgresql" as const, host: "db.example.com", certified: true };
  await accounts.setKey(id, key);
  await accounts.setDatabase(id, database);
  expect(await accounts.keeper(id)).toMatchObject({ key, database });

  const row = await db().keeper.findUniqueOrThrow({ where: { userId: id } });
  expect(Buffer.concat([row.key!, row.database!, row.dataKey]).toString("latin1")).not.toMatch(/sk-or|example|hidden/);
  await accounts.keeper(other);
  await db().keeper.update({ where: { userId: other }, data: { key: row.key } });
  await expect(accounts.keeper(other)).rejects.toThrow("can't be opened");

  await accounts.setKey(id, null);
  await accounts.setDatabase(id, null);
  expect(await accounts.keeper(id)).toMatchObject({ key: null, database: null });
});

there("ten tries an hour, also when they come at once, and each kind counts for itself", async () => {
  const id = await person();
  const tries = await Promise.all(Array.from({ length: 25 }, () => accounts.attempt(id, "database")));
  expect(tries.filter(Boolean).length).toBeLessThanOrEqual(MOST_ATTEMPTS);
  while (await accounts.attempt(id, "database"));
  expect(await db().attempt.count({ where: { userId: id } })).toBe(MOST_ATTEMPTS);
  expect(await accounts.attempt(id, "key")).toBe(true);
  await db().attempt.updateMany({ where: { userId: id }, data: { at: new Date(Date.now() - 3_700_000) } });
  expect(await accounts.attempt(id, "database")).toBe(true);
  expect(await db().attempt.count({ where: { userId: id, what: "database" } })).toBe(1);
});

there("counts of people, without anything else about them", async () => {
  await db().user.deleteMany();
  const day = 86_400_000;
  const ids = [await person(), await person(), await person(new Date(Date.now() - 3 * day)), await person(new Date(Date.now() - 40 * day))];
  for (const id of ids) await accounts.keeper(id);
  await accounts.seen(ids[0]);
  await accounts.seen(ids[0]);
  await db().keeper.update({ where: { userId: ids[1] }, data: { activeOn: new Date(dayOf(Date.now() - 6 * day)) } });
  await db().keeper.update({ where: { userId: ids[2] }, data: { activeOn: new Date(dayOf(Date.now() - 29 * day)) } });
  await db().keeper.update({ where: { userId: ids[3] }, data: { activeOn: new Date(dayOf(Date.now() - 30 * day)) } });
  expect((await accounts.keeper(ids[0])).activeOn).toBe(dayOf(Date.now()));

  const usage = await accounts.usage();
  expect(usage).toMatchObject({ people: 4, active: { today: 1, week: 2, month: 3 } });
  expect(usage.joined).toHaveLength(30);
  expect(usage.joined.at(-1)).toEqual({ day: dayOf(Date.now()), count: 2 });
  expect(usage.joined.at(-4)).toEqual({ day: dayOf(Date.now() - 3 * day), count: 1 });
  expect(usage.joined.reduce((sum, j) => sum + j.count, 0)).toBe(3);
});

there("removing a person takes everything of theirs, and nothing of anyone else", async () => {
  const [id, other] = [await person(), await person()];
  for (const userId of [id, other]) {
    await accounts.keeper(userId);
    await accounts.attempt(userId, "key");
    await db().session.create({ data: { id: randomUUID(), token: randomUUID(), expiresAt: new Date(Date.now() + 1000), userId } });
    await db().account.create({ data: { id: randomUUID(), accountId: randomUUID(), providerId: "google", userId } });
  }
  await accounts.remove(id);
  const left = async (userId: string) => (await Promise.all([db().session.count({ where: { userId } }), db().account.count({ where: { userId } }), db().keeper.count({ where: { userId } }), db().attempt.count({ where: { userId } })])).join();
  expect(await left(id)).toBe("0,0,0,0");
  expect(await left(other)).toBe("1,1,1,1");
  await expect(accounts.keeper(id)).rejects.toMatchObject({ code: "signed-out" });
  await accounts.signOut(other);
  expect(await left(other)).toBe("0,1,1,1");
});

there("nothing depends on two queries having the same connection, as behind Neon's pooler", async () => {
  const id = await person();
  await accounts.keeper(id);
  await accounts.attempt(id, "key");
  await accounts.seen(id);
  await accounts.usage();
  expect(await db().$queryRaw`SELECT name FROM pg_prepared_statements`).toEqual([]);
  // the server wrote down every statement it got, also those of all tests before
  const log = execFileSync("docker", ["logs", container!], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1e9 }) + spawnSync("docker", ["logs", container!], { encoding: "utf8", maxBuffer: 1e9 }).stderr;
  const lines = log.split("\n").filter((line) => /LOG: +(execute|statement)/.test(line));
  const process = (line: string) => /\[(\d+)\]/.exec(line)?.[1];
  const askvault = new Set(lines.filter((line) => /execute <unnamed>: .*"Keeper"/.test(line)).map(process));
  // (`migrate deploy` has connections of its own, with named statements, which is why it gets the direct address)
  const ours = lines.filter((line) => askvault.has(process(line)));
  expect(ours.length).toBeGreaterThan(50);
  expect(ours.filter((line) => /LOG: +execute (?!<unnamed>)/.test(line))).toEqual([]);
  expect(ours.filter((line) => /: *(SET (?!TRANSACTION)|LISTEN|DECLARE|CREATE TEMP|SELECT pg_advisory)/i.test(line))).toEqual([]);
}, 60_000);
