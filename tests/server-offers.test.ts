// @vitest-environment node
/** Which databases a person can connect: only the kinds that were tried on real ones. */
import { expect, test } from "vitest";
import { checkDatabase, OFFERS } from "@/lib/server/me";
import type { Asking, Server } from "@/lib/server/request";

const server = {
  env: { local: false },
  accounts: { attempt: async () => true },
  storeOf: () => {
    throw new Error("Nothing may be opened.");
  },
} as unknown as Server;
const asking = { userId: "ada", keeper: { key: null, database: null } } as unknown as Asking;

test.each([
  ["libsql://notes.turso.io?authToken=abc", "Turso"],
  ["libsql://notes.turso.io", "Turso"], // also without the token, which it would otherwise ask for
  ["https://notes-ada.turso.io", "Turso"],
  ["sqlserver://db.example.com:1433;database=notes;user=me;password=made-up", "SQL Server"],
])("%s is turned away with its reason", async (address, name) => {
  expect(OFFERS).toEqual(["postgresql", "mysql"]);
  expect(await checkDatabase(address, asking, server)).toEqual({ ok: false, message: `askvault hasn't been tested with ${name} yet. Use Postgres, MySQL or MariaDB.` });
});

test("the address of a page about the database isn't one", async () => {
  expect(await checkDatabase("https://console.neon.tech/app/projects/x", asking, server)).toEqual({ ok: false, message: expect.stringContaining("postgresql:// or mysql://") });
});
