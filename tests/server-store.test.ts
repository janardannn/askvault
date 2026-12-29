/** A person's database, here as a SQLite file. The same tests run on real servers with `npm run test:databases`. */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { DATABASE_KINDS } from "@/lib/api";
import { newDataKey } from "@/lib/server/crypto";
import { statementsFor } from "@/lib/server/store";
import { storeSuite } from "./databases/suite";
import { fileStore, sqliteFile, tempFolder } from "./server-fakes";

const folder = tempFolder();
afterAll(folder.remove);

storeSuite("SQLite", async () => ({
  open: (dataKey, which = "first") => fileStore(join(folder.path, `${which}.db`), dataKey),
  run: async (sql) => {
    const db = sqliteFile(join(folder.path, "first.db"));
    try {
      return sql.startsWith("SELECT") ? await db.$queryRawUnsafe(sql) : (await db.$executeRawUnsafe(sql), []);
    } finally {
      await db.$disconnect();
    }
  },
}));

test("the file holds none of the words that were saved", async () => {
  const path = join(folder.path, "words.db");
  const store = fileStore(path, newDataKey());
  await store.setUp();
  await store.save({ kind: "chat", id: "a", base: 0, body: new TextEncoder().encode(JSON.stringify({ title: "Tidewheel" })), token: "t" });
  await store.close();
  const files = readdirSync(folder.path).filter((name) => name.startsWith("words.db"));
  const content = files.map((name) => readFileSync(join(folder.path, name), "latin1")).join("");
  expect(content).toContain("askvault_store");
  expect(content).not.toMatch(/tidewheel/i);
});

test("the statements that people are shown are those Prisma would run", () => {
  for (const kind of DATABASE_KINDS) {
    const theirs = execFileSync("npx", ["prisma", "migrate", "diff", "--from-empty", "--to-schema", `prisma/store/${kind}.prisma`, "--script"], { encoding: "utf8", env: { ...process.env, CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1" }, stdio: ["ignore", "pipe", "ignore"] });
    const table = /CREATE TABLE [\s\S]*?\n\)[^;]*/.exec(theirs)![0];
    // two differences on purpose: the schema is always named, and ids are compared byte by byte
    const ours = statementsFor(kind).map((s) => s.replace('"public".', "").replaceAll(" COLLATE Latin1_General_BIN2", "").replace("COLLATE utf8mb4_bin", "COLLATE utf8mb4_unicode_ci"));
    expect(ours).toEqual([table]);
  }
}, 60_000);
