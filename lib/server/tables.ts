/** The one table askvault adds to a person's database, and the few words of SQL that differ between kinds of database. */

import type { DatabaseKind } from "@/lib/api";

/** With its schema where there is one, because a database may put new tables somewhere else by itself. */
export const TABLE: Record<DatabaseKind, string> = {
  postgresql: '"public"."askvault_store"',
  mysql: "`askvault_store`",
  sqlite: '"askvault_store"',
  sqlserver: "[dbo].[askvault_store]",
};

// As Prisma writes them for prisma/store/*.prisma, which a test compares. In MySQL and SQL Server
// "a" and "A" would be the same id otherwise, so there the names are compared byte by byte.
const STATEMENTS: Record<DatabaseKind, string> = {
  postgresql: `CREATE TABLE ${TABLE.postgresql} (
    "kind" VARCHAR(60) NOT NULL,
    "id" VARCHAR(120) NOT NULL,
    "version" INTEGER NOT NULL,
    "at" BIGINT NOT NULL,
    "token" VARCHAR(40) NOT NULL,
    "gone" BOOLEAN NOT NULL,
    "body" BYTEA,

    CONSTRAINT "askvault_store_pkey" PRIMARY KEY ("kind","id")
)`,
  mysql: `CREATE TABLE ${TABLE.mysql} (
    \`kind\` VARCHAR(60) NOT NULL,
    \`id\` VARCHAR(120) NOT NULL,
    \`version\` INTEGER NOT NULL,
    \`at\` BIGINT NOT NULL,
    \`token\` VARCHAR(40) NOT NULL,
    \`gone\` BOOLEAN NOT NULL,
    \`body\` LONGBLOB NULL,

    PRIMARY KEY (\`kind\`, \`id\`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
  sqlite: `CREATE TABLE ${TABLE.sqlite} (
    "kind" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "at" BIGINT NOT NULL,
    "token" TEXT NOT NULL,
    "gone" BOOLEAN NOT NULL,
    "body" BLOB,

    PRIMARY KEY ("kind", "id")
)`,
  sqlserver: `CREATE TABLE ${TABLE.sqlserver} (
    [kind] NVARCHAR(60) COLLATE Latin1_General_BIN2 NOT NULL,
    [id] NVARCHAR(120) COLLATE Latin1_General_BIN2 NOT NULL,
    [version] INT NOT NULL,
    [at] BIGINT NOT NULL,
    [token] NVARCHAR(40) NOT NULL,
    [gone] BIT NOT NULL,
    [body] VARBINARY(max),
    CONSTRAINT [askvault_store_pkey] PRIMARY KEY CLUSTERED ([kind],[id])
)`,
};

/** What is run to add the table. */
export const statementsFor = (kind: DatabaseKind): string[] => [STATEMENTS[kind]];

export const dropStatement = (kind: DatabaseKind) => `DROP TABLE ${TABLE[kind]}`;

/** Every row but the mark of the owner, without its body, and how many bytes that has. With no kinds or ids given, for all of them. */
export function headsQuery(kind: DatabaseKind, kinds: number, ids = 0): string {
  const name = (column: string) => (kind === "mysql" ? `\`${column}\`` : `"${column}"`);
  const place = (n: number) => ({ postgresql: `$${n}`, sqlserver: `@P${n}`, mysql: "?", sqlite: "?" })[kind];
  const among = (column: string, count: number, before: number) => `${name(column)} IN (${Array.from({ length: count }, (_, i) => place(before + i + 1)).join(", ")})`;
  const columns = ["kind", "id", "version", "at", "token", "gone"].map(name).join(", ");
  const size = `${kind === "sqlserver" ? "DATALENGTH" : "LENGTH"}(${name("body")})`;
  const which = [kinds ? among("kind", kinds, 0) : `${name("kind")} <> 'meta'`, ...(ids ? [among("id", ids, kinds)] : [])].join(" AND ");
  return `SELECT ${columns}, ${size} AS ${name("size")} FROM ${TABLE[kind]} WHERE ${which}`;
}
